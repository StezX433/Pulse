package engine

import (
	"math/rand/v2"
	"time"
)

const (
	firstRetryDelay = 2 * time.Second
	maxRetryDelay   = 10 * time.Minute
)

// Backoff returns how long to wait after the given number of failures. The delay doubles each time.
// Up to half of it is random, so tasks that failed together do not all retry together.
func Backoff(failures int) time.Duration {
	delay := firstRetryDelay
	for range failures - 1 {
		delay = min(delay*2, maxRetryDelay)
	}
	return delay/2 + rand.N(delay/2)
}
