// Package config reads the worker's settings from environment variables.
package config

import (
	"errors"
	"fmt"
	"log/slog"
	"os"
	"strconv"
)

type Config struct {
	DatabaseURL string
	RedisURL    string
	// Concurrency is how many tasks run at the same time.
	Concurrency int
	LogLevel    slog.Level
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
	cfg.Concurrency = 10
	if value := os.Getenv("WORKER_CONCURRENCY"); value != "" {
		n, err := strconv.Atoi(value)
		if err != nil || n < 1 || n > 1000 {
			errs = append(errs, errors.New("WORKER_CONCURRENCY must be a number from 1 to 1000"))
		}
		cfg.Concurrency = n
	}
	if level := os.Getenv("LOG_LEVEL"); level != "" {
		if err := cfg.LogLevel.UnmarshalText([]byte(level)); err != nil {
			errs = append(errs, fmt.Errorf("LOG_LEVEL: %w", err))
		}
	}
	return cfg, errors.Join(errs...)
}
