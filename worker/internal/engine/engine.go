// Package engine connects the queue, the database and the handlers.
package engine

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"sync"
	"time"

	"github.com/StezX433/Pulse/worker/internal/handler"
	"github.com/StezX433/Pulse/worker/internal/metrics"
	"github.com/StezX433/Pulse/worker/internal/queue"
	"github.com/StezX433/Pulse/worker/internal/store"
)

const (
	// idleDelay is how long to wait before checking an empty queue again.
	idleDelay = 100 * time.Millisecond
	// errorDelay is how long to wait after the queue could not be read.
	errorDelay = time.Second
	// ioTimeout limits each call to PostgreSQL or Redis while a task is being handled.
	ioTimeout = 10 * time.Second
	// stopDelay is how long handlers get to return once they have been told to stop.
	stopDelay = 5 * time.Second
)

type Engine struct {
	queue    *queue.Queue
	store    *store.Store
	handlers handler.Registry
	metrics  *metrics.Metrics
	log      *slog.Logger
	cfg      Config
	// slots limits concurrency. It holds one item for each running task, and for each task that may
	// start once the queue has been read.
	slots chan struct{}
	// reclaimedAt is when the queue was last checked for abandoned messages.
	reclaimedAt time.Time

	mu      sync.Mutex
	running map[store.Attempt]*runningTask
}

type Config struct {
	// Concurrency is how many tasks run at the same time.
	Concurrency int
	// Lease is how long a task stays with a worker that has stopped responding.
	Lease time.Duration
	// ShutdownGrace is how long running tasks may continue after the worker is told to stop.
	ShutdownGrace time.Duration
	// Backoff returns how long to wait before a retry, given how many times the task has failed.
	Backoff func(failures int) time.Duration
}

func New(
	q *queue.Queue, s *store.Store, h handler.Registry, m *metrics.Metrics, log *slog.Logger, cfg Config,
) *Engine {
	return &Engine{
		queue: q, store: s, handlers: h, metrics: m, log: log, cfg: cfg,
		slots:   make(chan struct{}, cfg.Concurrency),
		running: make(map[store.Attempt]*runningTask),
	}
}

// Run runs tasks until ctx is cancelled. The running ones then have ShutdownGrace to finish. After
// that they are stopped, and given back so that another worker can run them.
func (e *Engine) Run(ctx context.Context) error {
	if err := e.store.Register(ctx, e.cfg.Concurrency, e.cfg.Lease); err != nil {
		return err
	}
	// Both keep going during shutdown, while tasks are still running.
	announceCtx, stopAnnouncements := context.WithCancel(context.WithoutCancel(ctx))
	var announcements sync.WaitGroup
	announcements.Go(func() { e.queue.SendAnnouncements(announceCtx) })
	defer announcements.Wait()
	defer stopAnnouncements()
	e.queue.AnnounceChange()

	heartbeatCtx, stopHeartbeat := context.WithCancel(context.WithoutCancel(ctx))
	var heartbeat sync.WaitGroup
	heartbeat.Go(func() { e.heartbeat(heartbeatCtx) })

	e.runTasks(ctx)

	stopHeartbeat()
	heartbeat.Wait()
	unregisterCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), ioTimeout)
	defer cancel()
	err := errors.Join(e.queue.Close(unregisterCtx), e.store.Unregister(unregisterCtx))
	e.queue.AnnounceChange()
	return err
}

func (e *Engine) runTasks(ctx context.Context) {
	var running sync.WaitGroup
	for {
		// Only take messages that can start right away, and leave the rest for other workers.
		free := e.takeSlots(ctx)
		if free == 0 {
			e.drain(&running)
			return
		}
		messages := e.read(ctx, free)
		e.releaseSlots(free - len(messages))

		for _, message := range messages {
			running.Go(func() {
				defer e.releaseSlots(1)
				// Tasks that have started are allowed to finish.
				e.process(context.WithoutCancel(ctx), message)
			})
		}
	}
}

// drain waits for running tasks, and stops them if they take too long.
func (e *Engine) drain(running *sync.WaitGroup) {
	done := make(chan struct{})
	go func() {
		running.Wait()
		close(done)
	}()

	select {
	case <-done:
		return
	case <-time.After(e.cfg.ShutdownGrace):
	}

	tasks := e.runningTasks()
	e.log.Warn("stopping tasks that did not finish in time", "tasks", len(tasks))
	for _, task := range tasks {
		task.stop(errShutdown)
	}
	select {
	case <-done:
	case <-time.After(stopDelay):
		// Their leases expire, and the scheduler then recovers them.
		e.log.Error("some tasks ignored the request to stop")
	}
}

// takeSlots waits for a free slot, then takes all that are free. It returns 0 once ctx is cancelled.
func (e *Engine) takeSlots(ctx context.Context) int {
	select {
	case e.slots <- struct{}{}:
	case <-ctx.Done():
		return 0
	}
	taken := 1
	for {
		select {
		case e.slots <- struct{}{}:
			taken++
		default:
			if ctx.Err() != nil {
				e.releaseSlots(taken)
				return 0
			}
			return taken
		}
	}
}

func (e *Engine) releaseSlots(n int) {
	for range n {
		<-e.slots
	}
}

// read returns up to max messages. If there are none, it waits a little before returning.
func (e *Engine) read(ctx context.Context, max int) []queue.Message {
	messages, err := e.readQueue(ctx, max)
	if err != nil && ctx.Err() == nil {
		e.log.Error("could not read the queue", "error", err)
		wait(ctx, errorDelay)
	} else if len(messages) == 0 {
		wait(ctx, idleDelay)
	}
	return messages
}

// readQueue looks for messages abandoned by other workers from time to time, and for new ones
// otherwise.
func (e *Engine) readQueue(ctx context.Context, max int) ([]queue.Message, error) {
	if time.Since(e.reclaimedAt) >= e.cfg.Lease {
		messages, err := e.queue.Reclaim(ctx, max, e.cfg.Lease)
		if err != nil || len(messages) > 0 {
			return messages, err
		}
		e.reclaimedAt = time.Now()
	}
	return e.queue.Read(ctx, max)
}

func wait(ctx context.Context, d time.Duration) {
	select {
	case <-time.After(d):
	case <-ctx.Done():
	}
}

// process runs one task. The message is acknowledged only once the outcome is saved.
func (e *Engine) process(ctx context.Context, m queue.Message) {
	log := e.log.With("task", m.TaskID)

	claimCtx, cancel := context.WithTimeout(ctx, ioTimeout)
	defer cancel()
	task, err := e.store.Claim(claimCtx, m.TaskID, e.cfg.Lease)
	switch {
	case errors.Is(err, store.ErrNotClaimable):
		log.Info("skipped a task that is not queued")
	case err != nil:
		// The task is still queued, so the scheduler will send it again.
		log.Error("could not claim task", "error", err)
		return
	default:
		e.queue.AnnounceChange()
		if err := e.execute(ctx, task, log); err != nil {
			log.Error("could not save the outcome", "error", err)
			return
		}
		e.queue.AnnounceChange()
	}

	ackCtx, cancel := context.WithTimeout(ctx, ioTimeout)
	defer cancel()
	if err := e.queue.Ack(ackCtx, m); err != nil {
		log.Error("could not acknowledge message", "error", err)
	}
}

// execute runs a claimed task and saves its outcome.
func (e *Engine) execute(ctx context.Context, task store.Task, log *slog.Logger) error {
	log = log.With("type", task.Type, "attempt", task.Attempt)
	start := time.Now()
	e.metrics.Started(task.Waited)
	status := statusUnsaved
	var duration time.Duration
	defer func() { e.metrics.Finished(e.typeLabel(task.Type), status, duration) }()

	result, runErr := e.run(ctx, task)
	duration = time.Since(start)
	log = log.With("duration", duration.String())
	if panicErr, ok := errors.AsType[*handler.PanicError](runErr); ok {
		log.Error("handler panicked", "error", runErr, "stack", string(panicErr.Stack))
	}

	ctx, cancel := context.WithTimeout(ctx, ioTimeout)
	defer cancel()

	var newStatus string
	var err error
	if runErr == nil {
		newStatus = "COMPLETED"
		err = e.store.Complete(ctx, task, result)
		if errors.Is(err, store.ErrUnstorable) {
			runErr = handler.Permanent(err)
		}
	}
	if errors.Is(runErr, errShutdown) {
		newStatus, err = e.store.Release(ctx, task, runErr.Error())
		log = log.With("status", newStatus)
	} else if runErr != nil {
		newStatus, err = e.store.Fail(ctx, task, runErr.Error(), handler.IsPermanent(runErr), e.cfg.Backoff(task.Tries))
		log = log.With("status", newStatus)
	}
	if err == nil {
		status = newStatus
	}

	switch {
	case errors.Is(err, store.ErrStale):
		log.Warn("discarded the outcome of an outdated attempt")
	case err != nil:
		return err
	case errors.Is(runErr, errCancelRequested):
		log.Info("task cancelled")
	case runErr != nil:
		log.Warn("task failed", "error", runErr)
	default:
		log.Info("task completed")
	}
	return nil
}

// statusUnsaved is reported for attempts whose outcome was not saved, for example because the worker
// lost its lease.
const statusUnsaved = "unsaved"

// typeLabel keeps clients from creating a new metric with every task type they make up.
func (e *Engine) typeLabel(taskType string) string {
	if _, ok := e.handlers[taskType]; !ok {
		return "unknown"
	}
	return taskType
}

// run calls the handler, and stops it if it takes too long, if someone cancels the task, or if the
// task no longer belongs to this worker.
func (e *Engine) run(ctx context.Context, task store.Task) (json.RawMessage, error) {
	ctx, stop := context.WithCancelCause(ctx)
	defer stop(nil)
	defer e.track(store.Attempt{TaskID: task.ID, Number: task.Attempt}, stop)()

	ctx, cancel := context.WithTimeoutCause(ctx, task.Timeout, fmt.Errorf("timed out after %s", task.Timeout))
	defer cancel()

	result, err := e.handlers.Run(ctx, task.Type, task.Payload)
	if err != nil && ctx.Err() != nil {
		// Say why the handler was stopped, rather than just "context deadline exceeded".
		return nil, context.Cause(ctx)
	}
	return result, err
}
