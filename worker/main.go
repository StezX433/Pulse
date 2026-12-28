// Command worker runs Pulse tasks.
package main

import (
	"context"
	"crypto/rand"
	"fmt"
	"log/slog"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/redis/go-redis/v9"

	"github.com/StezX433/Pulse/worker/internal/config"
	"github.com/StezX433/Pulse/worker/internal/engine"
	"github.com/StezX433/Pulse/worker/internal/handler"
	"github.com/StezX433/Pulse/worker/internal/metrics"
	"github.com/StezX433/Pulse/worker/internal/queue"
	"github.com/StezX433/Pulse/worker/internal/store"
)

const connectTimeout = 10 * time.Second

func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, "worker:", err)
		os.Exit(1)
	}
}

func run() error {
	cfg, err := config.Load()
	if err != nil {
		return err
	}
	log := slog.New(slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{Level: cfg.LogLevel}))

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	db, err := connectPostgres(ctx, cfg.DatabaseURL)
	if err != nil {
		return err
	}
	defer db.Close()

	rdb, err := connectRedis(ctx, cfg.RedisURL)
	if err != nil {
		return err
	}
	defer rdb.Close()

	name, err := workerName()
	if err != nil {
		return err
	}
	tasks, err := queue.New(ctx, rdb, name)
	if err != nil {
		return err
	}

	// A second Ctrl+C stops the process at once.
	context.AfterFunc(ctx, stop)

	log = log.With("worker", name)
	log.Info("worker started", "concurrency", cfg.Concurrency)
	// Kept until the end of the shutdown, while tasks are still running.
	measurements := metrics.New(cfg.Concurrency)
	metricsCtx, stopMetrics := context.WithCancel(context.WithoutCancel(ctx))
	defer stopMetrics()
	if cfg.MetricsAddress != "" {
		go func() {
			// Tasks matter more than metrics, so the worker carries on without them.
			if err := measurements.Serve(metricsCtx, cfg.MetricsAddress); err != nil {
				log.Error("could not serve metrics", "error", err)
			}
		}()
	}

	handlers := handler.Builtin()
	handlers["http"] = handler.HTTP(cfg.HTTPAllowedHosts)
	err = engine.New(tasks, store.New(db, name), handlers, measurements, log, engine.Config{
		Concurrency:   cfg.Concurrency,
		Lease:         cfg.Lease,
		ShutdownGrace: cfg.ShutdownGrace,
		Backoff:       engine.Backoff,
	}).Run(ctx)
	if err != nil {
		return err
	}
	log.Info("worker stopped")
	return nil
}

// workerName is readable, and unique even if a host runs several workers or restarts one.
func workerName() (string, error) {
	host, err := os.Hostname()
	if err != nil {
		return "", fmt.Errorf("read host name: %w", err)
	}
	return fmt.Sprintf("%s-%s", host, strings.ToLower(rand.Text()[:8])), nil
}

func connectPostgres(ctx context.Context, url string) (*pgxpool.Pool, error) {
	ctx, cancel := context.WithTimeout(ctx, connectTimeout)
	defer cancel()

	db, err := pgxpool.New(ctx, url)
	if err != nil {
		return nil, fmt.Errorf("connect to PostgreSQL: %w", err)
	}
	if err := db.Ping(ctx); err != nil {
		db.Close()
		return nil, fmt.Errorf("connect to PostgreSQL: %w", err)
	}
	return db, nil
}

func connectRedis(ctx context.Context, url string) (*redis.Client, error) {
	ctx, cancel := context.WithTimeout(ctx, connectTimeout)
	defer cancel()

	options, err := redis.ParseURL(url)
	if err != nil {
		return nil, fmt.Errorf("parse REDIS_URL: %w", err)
	}
	rdb := redis.NewClient(options)
	if err := rdb.Ping(ctx).Err(); err != nil {
		rdb.Close()
		return nil, fmt.Errorf("connect to Redis: %w", err)
	}
	return rdb, nil
}
