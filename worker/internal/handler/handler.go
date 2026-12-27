// Package handler contains the code that runs tasks.
package handler

import (
	"context"
	"encoding/json"
	"fmt"
)

// Handler runs one type of task. The result is stored as JSON.
//
// A task can run more than once, for example if a worker crashes after doing the work but before
// saving the result. Handlers must therefore be safe to repeat.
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

// Run finds the handler for a task type, runs it, and returns the result as JSON.
func (r Registry) Run(ctx context.Context, taskType string, payload json.RawMessage) (json.RawMessage, error) {
	handle, ok := r[taskType]
	if !ok {
		return nil, fmt.Errorf("no handler for task type %q", taskType)
	}
	result, err := handle(ctx, payload)
	if err != nil {
		return nil, err
	}
	encoded, err := json.Marshal(result)
	if err != nil {
		return nil, fmt.Errorf("encode result: %w", err)
	}
	return encoded, nil
}
