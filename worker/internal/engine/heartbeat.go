package engine

import (
	"context"
	"errors"
	"maps"
	"slices"
	"time"

	"github.com/StezX433/Pulse/worker/internal/store"
)

// beatsPerLease leaves room for several failed heartbeats before a lease expires.
const beatsPerLease = 6

// heartbeat reports that the worker is alive, and renews its leases, until ctx is cancelled.
func (e *Engine) heartbeat(ctx context.Context) {
	ticker := time.NewTicker(e.cfg.Lease / beatsPerLease)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			e.beat(ctx)
		}
	}
}

func (e *Engine) beat(ctx context.Context) {
	ctx, cancel := context.WithTimeout(ctx, min(ioTimeout, e.cfg.Lease/2))
	defer cancel()

	running := e.runningTasks()
	if err := e.store.Heartbeat(ctx, len(running)); err != nil {
		e.log.Error("could not report that the worker is alive", "error", err)
	}
	if len(running) == 0 {
		return
	}

	leaseEnd := time.Now().Add(e.cfg.Lease)
	renewals, err := e.store.RenewLeases(ctx, slices.Collect(maps.Keys(running)), e.cfg.Lease)
	if err != nil {
		e.log.Error("could not renew leases", "error", err)
	}
	for attempt, task := range running {
		renewal, renewed := renewals[attempt]
		switch {
		case renewed && renewal.CancelRequested:
			task.leaseEnd = leaseEnd
			task.stop(errCancelRequested)
		case renewed:
			task.leaseEnd = leaseEnd
		case err == nil || time.Now().After(task.leaseEnd):
			// Another worker may be running the task by now.
			task.stop(errLeaseLost)
		}
	}
}

var (
	errLeaseLost       = errors.New("the worker lost its lease on the task")
	errCancelRequested = errors.New("cancelled on request")
	errShutdown        = errors.New("the worker shut down before the task finished")
)

type runningTask struct {
	stop context.CancelCauseFunc
	// leaseEnd is only used by the heartbeat once the task is tracked.
	leaseEnd time.Time
}

// track adds a running attempt, so that its lease is renewed until untrack is called. If the lease is
// lost, stop is called.
func (e *Engine) track(a store.Attempt, stop context.CancelCauseFunc) (untrack func()) {
	e.mu.Lock()
	defer e.mu.Unlock()
	e.running[a] = &runningTask{stop: stop, leaseEnd: time.Now().Add(e.cfg.Lease)}

	return func() {
		e.mu.Lock()
		defer e.mu.Unlock()
		delete(e.running, a)
	}
}

// runningTasks returns a copy, so that tasks can start and finish while it is used.
func (e *Engine) runningTasks() map[store.Attempt]*runningTask {
	e.mu.Lock()
	defer e.mu.Unlock()
	return maps.Clone(e.running)
}
