// Package engine connects the queue, the database and the handlers.
package engine

import (
	"context"
	"errors"
	"log/slog"
	"sync"
	"time"

	"github.com/StezX433/Pulse/worker/internal/handler"
	"github.com/StezX433/Pulse/worker/internal/queue"
	"github.com/StezX433/Pulse/worker/internal/store"
)

const (
	// idleDelay is how long to wait before checking an empty queue again.
	idleDelay = 100 * time.Millisecond
	// errorDelay is how long to wait after the queue could not be read.
	errorDelay = time.Second
)

type Engine struct {
	queue    *queue.Queue
	store    *store.Store
	handlers handler.Registry
	log      *slog.Logger
	// slots holds one item for each running task.
	slots chan struct{}
}

func New(q *queue.Queue, s *store.Store, h handler.Registry, log *slog.Logger, concurrency int) *Engine {
	return &Engine{queue: q, store: s, handlers: h, log: log, slots: make(chan struct{}, concurrency)}
}

// Run runs tasks until ctx is cancelled, then waits for the running ones to finish.
func (e *Engine) Run(ctx context.Context) {
	var running sync.WaitGroup
	defer running.Wait()

	for {
		// Only take messages that can start right away, and leave the rest for other workers.
		free := e.takeSlots(ctx)
		if free == 0 {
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
	messages, err := e.queue.Read(ctx, max)
	if err != nil && ctx.Err() == nil {
		e.log.Error("could not read the queue", "error", err)
		wait(ctx, errorDelay)
	} else if len(messages) == 0 {
		wait(ctx, idleDelay)
	}
	return messages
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

	task, err := e.store.Claim(ctx, m.TaskID)
	switch {
	case errors.Is(err, store.ErrNotClaimable):
		log.Info("skipped a task that is not queued")
	case err != nil:
		// The task is still queued, so the scheduler will send it again.
		log.Error("could not claim task", "error", err)
		return
	default:
		if err := e.execute(ctx, task, log); err != nil {
			log.Error("could not save the outcome", "error", err)
			return
		}
	}

	if err := e.queue.Ack(ctx, m); err != nil {
		log.Error("could not acknowledge message", "error", err)
	}
}

// execute runs a claimed task and saves its outcome.
func (e *Engine) execute(ctx context.Context, task store.Task, log *slog.Logger) error {
	log = log.With("type", task.Type, "attempt", task.Attempt)
	start := time.Now()

	result, runErr := e.handlers.Run(ctx, task.Type, task.Payload)
	log = log.With("duration", time.Since(start).String())

	var err error
	if runErr == nil {
		err = e.store.Complete(ctx, task, result)
		if errors.Is(err, store.ErrUnstorable) {
			runErr = err
		}
	}
	if runErr != nil {
		err = e.store.Fail(ctx, task, runErr.Error())
	}

	switch {
	case errors.Is(err, store.ErrStale):
		log.Warn("discarded the outcome of an outdated attempt")
	case err != nil:
		return err
	case runErr != nil:
		log.Warn("task failed", "error", runErr)
	default:
		log.Info("task completed")
	}
	return nil
}
