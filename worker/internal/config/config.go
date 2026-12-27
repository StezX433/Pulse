// Package config reads the worker's settings from environment variables.
package config

import (
	"errors"
	"fmt"
	"log/slog"
	"os"
	"strconv"
	"time"
)

type Config struct {
	DatabaseURL string
	RedisURL    string
	// Concurrency is how many tasks run at the same time.
	Concurrency int
	// Lease is how long a task stays with a worker that has stopped responding.
	Lease time.Duration
	// ShutdownGrace is how long running tasks may continue after the worker is told to stop.
	ShutdownGrace time.Duration
	LogLevel      slog.Level
}

// Load reports every invalid setting at once.
func Load() (Config, error) {
	var cfg Config
	var errs []error

	cfg.DatabaseURL = os.Getenv("DATABASE_URL")
	if cfg.DatabaseURL == "" {
		errs = append(errs, errors.New("DATABASE_URL is not set"))
	}
	cfg.RedisURL = os.Getenv("REDIS_URL")
	if cfg.RedisURL == "" {
		errs = append(errs, errors.New("REDIS_URL is not set"))
	}
	number := func(name string, fallback, min, max int) int {
		value := os.Getenv(name)
		if value == "" {
			return fallback
		}
		n, err := strconv.Atoi(value)
		if err != nil || n < min || n > max {
			errs = append(errs, fmt.Errorf("%s must be a number from %d to %d", name, min, max))
		}
		return n
	}
	cfg.Concurrency = number("WORKER_CONCURRENCY", 10, 1, 1000)
	cfg.Lease = time.Duration(number("WORKER_LEASE_SECONDS", 30, 1, 3600)) * time.Second
	cfg.ShutdownGrace = time.Duration(number("WORKER_SHUTDOWN_SECONDS", 30, 0, 3600)) * time.Second
	if level := os.Getenv("LOG_LEVEL"); level != "" {
		if err := cfg.LogLevel.UnmarshalText([]byte(level)); err != nil {
			errs = append(errs, fmt.Errorf("LOG_LEVEL: %w", err))
		}
	}
	return cfg, errors.Join(errs...)
}
