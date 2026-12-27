// Package engine connects the queue, the database and the handlers.
package engine

import (
	"context"
	"errors"
	"log/slog"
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
}

func New(q *queue.Queue, s *store.Store, h handler.Registry, log *slog.Logger) *Engine {
	return &Engine{queue: q, store: s, handlers: h, log: log}
}

// Run runs tasks until ctx is cancelled, then waits for the current task to finish.
func (e *Engine) Run(ctx context.Context) {
	for ctx.Err() == nil {
		messages := e.read(ctx, 1)
		for _, message := range messages {
			// Tasks that have started are allowed to finish.
			e.process(context.WithoutCancel(ctx), message)
		}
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
