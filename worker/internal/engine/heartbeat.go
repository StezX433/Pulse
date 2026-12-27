package engine

import (
	"context"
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

	attempts := e.runningAttempts()
	if err := e.store.Heartbeat(ctx, len(attempts)); err != nil {
		e.log.Error("could not report that the worker is alive", "error", err)
	}
	if len(attempts) == 0 {
		return
	}
	if _, err := e.store.RenewLeases(ctx, attempts, e.cfg.Lease); err != nil {
		e.log.Error("could not renew leases", "error", err)
	}
}

// track adds a running attempt, so that its lease is renewed until untrack is called.
func (e *Engine) track(a store.Attempt) (untrack func()) {
	e.mu.Lock()
	defer e.mu.Unlock()
	e.running[a] = struct{}{}

	return func() {
		e.mu.Lock()
		defer e.mu.Unlock()
		delete(e.running, a)
	}
}

func (e *Engine) runningAttempts() []store.Attempt {
	e.mu.Lock()
	defer e.mu.Unlock()
	return slices.Collect(maps.Keys(e.running))
}
