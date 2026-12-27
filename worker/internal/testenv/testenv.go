// Package testenv gives tests a real PostgreSQL and Redis. Start them with "docker compose up -d".
package testenv

import (
	"cmp"
	"context"
	"crypto/rand"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/redis/go-redis/v9"
)

// Postgres creates a separate, migrated database that is dropped when the test ends.
func Postgres(t *testing.T) *pgxpool.Pool {
	t.Helper()
	ctx := context.Background()
	serverURL := cmp.Or(os.Getenv("TEST_DATABASE_URL"), "postgres://pulse:pulse@127.0.0.1:5432/pulse")

	server, err := pgx.Connect(ctx, serverURL)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { server.Close(ctx) })

	name := "pulse_test_" + strings.ToLower(rand.Text())
	if _, err := server.Exec(ctx, "create database "+name); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if _, err := server.Exec(ctx, "drop database "+name+" with (force)"); err != nil {
			t.Error(err)
		}
	})

	cfg, err := pgxpool.ParseConfig(serverURL)
	if err != nil {
		t.Fatal(err)
	}
	cfg.ConnConfig.Database = name
	db, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(db.Close)

	migrate(t, db)
	return db
}

func migrate(t *testing.T, db *pgxpool.Pool) {
	t.Helper()
	_, thisFile, _, _ := runtime.Caller(0)
	pattern := filepath.Join(filepath.Dir(thisFile), "..", "..", "..", "db", "migrations", "*.sql")
	files, err := filepath.Glob(pattern) // Sorted by name.
	if err != nil || len(files) == 0 {
		t.Fatalf("no migrations found at %s (%v)", pattern, err)
	}
	for _, file := range files {
		sql, err := os.ReadFile(file)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := db.Exec(context.Background(), string(sql)); err != nil {
			t.Fatalf("%s: %v", filepath.Base(file), err)
		}
	}
}

// Redis returns an empty Redis database, kept apart from real queues. Its tests must not run in
// parallel, and must all be in one package.
func Redis(t *testing.T) *redis.Client {
	t.Helper()
	options, err := redis.ParseURL(cmp.Or(os.Getenv("TEST_REDIS_URL"), "redis://127.0.0.1:6379/14"))
	if err != nil {
		t.Fatal(err)
	}
	rdb := redis.NewClient(options)
	t.Cleanup(func() { rdb.Close() })
	if err := rdb.FlushDB(context.Background()).Err(); err != nil {
		t.Fatal(err)
	}
	return rdb
}
