package handler

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"
)

func TestRun(t *testing.T) {
	registry := Builtin()
	registry["fail"] = func(context.Context, json.RawMessage) (any, error) {
		return nil, errors.New("card declined")
	}
	registry["unencodable"] = func(context.Context, json.RawMessage) (any, error) {
		return make(chan int), nil
	}
	registry["panic"] = func(context.Context, json.RawMessage) (any, error) {
		var m map[string]int
		m["x"] = 1
		return nil, nil
	}
	registry["nothing"] = func(context.Context, json.RawMessage) (any, error) {
		return nil, nil
	}

	tests := []struct {
		name, taskType, payload string
		want, wantErr           string
		permanent               bool
	}{
		{name: "echo", taskType: "echo", payload: `{"a":[1,"two"]}`, want: `{"a":[1,"two"]}`},
		{name: "sleep", taskType: "sleep", payload: `{"seconds":0.001}`, want: `{"slept":0.001}`},
		{name: "sleep negative", taskType: "sleep", payload: `{"seconds":-1}`, wantErr: "between 0 and 86400", permanent: true},
		{name: "sleep wrong type", taskType: "sleep", payload: `{"seconds":"1"}`, wantErr: "invalid payload", permanent: true},
		{name: "no result", taskType: "nothing", want: `null`},
		{name: "handler error", taskType: "fail", wantErr: "card declined"},
		{name: "panic", taskType: "panic", wantErr: "handler panicked: assignment to entry in nil map"},
		{name: "unencodable result", taskType: "unencodable", wantErr: "encode result", permanent: true},
		{name: "unknown type", taskType: "nope", wantErr: `no handler for task type "nope"`},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, err := registry.Run(t.Context(), tt.taskType, json.RawMessage(tt.payload))
			if tt.wantErr != "" {
				if err == nil || !strings.Contains(err.Error(), tt.wantErr) {
					t.Fatalf("got error %v, want one containing %q", err, tt.wantErr)
				}
				if got := IsPermanent(err); got != tt.permanent {
					t.Errorf("permanent: got %t, want %t", got, tt.permanent)
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			if string(got) != tt.want {
				t.Errorf("got %s, want %s", got, tt.want)
			}
		})
	}
}

func TestSleepStopsWhenCancelled(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), 10*time.Millisecond)
	defer cancel()

	_, err := Builtin().Run(ctx, "sleep", json.RawMessage(`{"seconds":60}`))
	if !errors.Is(err, context.DeadlineExceeded) {
		t.Errorf("got %v, want deadline exceeded", err)
	}
}
