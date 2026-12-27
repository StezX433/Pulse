package handler

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"
)

const maxSleep = 24 * time.Hour

// echo returns its payload.
func echo(_ context.Context, payload json.RawMessage) (any, error) {
	return payload, nil
}

// sleep waits for the number of seconds in the payload, for example {"seconds": 1.5}.
func sleep(ctx context.Context, payload json.RawMessage) (any, error) {
	var input struct {
		Seconds float64 `json:"seconds"`
	}
	if err := json.Unmarshal(payload, &input); err != nil {
		return nil, Permanent(fmt.Errorf("invalid payload: %w", err))
	}
	if input.Seconds < 0 || input.Seconds > maxSleep.Seconds() {
		return nil, Permanent(errors.New("seconds must be between 0 and 86400"))
	}

	select {
	case <-time.After(time.Duration(input.Seconds * float64(time.Second))):
		return map[string]float64{"slept": input.Seconds}, nil
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}
