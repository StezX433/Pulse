// Package handler contains the code that runs tasks.
package handler

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"runtime/debug"
)

// Handler runs one type of task. The result is stored as JSON.
//
// A task can run more than once, for example if a worker crashes after doing the work but before
// saving the result. Handlers must therefore be safe to repeat.
//
// Handlers must return soon after ctx is cancelled. Go cannot stop them by force, so one that ignores
// ctx keeps its slot until it returns.
type Handler func(ctx context.Context, payload json.RawMessage) (result any, err error)

// Registry maps task types to handlers.
type Registry map[string]Handler

// Builtin returns the handlers that come with Pulse.
func Builtin() Registry {
	return Registry{
		"echo":  echo,
		"sleep": sleep,
	}
}

type permanentError struct{ error }

func (e permanentError) Unwrap() error { return e.error }

// Permanent marks an error that trying again cannot fix, such as an invalid payload. The task is not
// retried.
func Permanent(err error) error {
	return permanentError{err}
}

func IsPermanent(err error) bool {
	_, ok := errors.AsType[permanentError](err)
	return ok
}

// PanicError is returned when a handler panics.
type PanicError struct {
	Value any
	Stack []byte
}

func (e *PanicError) Error() string {
	return fmt.Sprintf("handler panicked: %v", e.Value)
}

// Run finds the handler for a task type, runs it, and returns the result as JSON.
func (r Registry) Run(ctx context.Context, taskType string, payload json.RawMessage) (encoded json.RawMessage, err error) {
	defer func() {
		if value := recover(); value != nil {
			encoded, err = nil, &PanicError{Value: value, Stack: debug.Stack()}
		}
	}()

	handle, ok := r[taskType]
	if !ok {
		return nil, fmt.Errorf("no handler for task type %q", taskType)
	}
	result, err := handle(ctx, payload)
	if err != nil {
		return nil, err
	}
	encoded, err = json.Marshal(result)
	if err != nil {
		return nil, Permanent(fmt.Errorf("encode result: %w", err))
	}
	return encoded, nil
}
