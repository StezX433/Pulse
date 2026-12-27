package engine

import (
	"testing"
	"time"
)

func TestBackoff(t *testing.T) {
	tests := map[int]time.Duration{
		1:   2 * time.Second,
		2:   4 * time.Second,
		5:   32 * time.Second,
		20:  10 * time.Minute,
		500: 10 * time.Minute,
	}
	for failures, limit := range tests {
		for range 100 {
			if got := Backoff(failures); got < limit/2 || got >= limit {
				t.Fatalf("after %d failures: got %s, want from %s up to %s", failures, got, limit/2, limit)
			}
		}
	}
}
