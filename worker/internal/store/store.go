// Package store reads and updates tasks in PostgreSQL.
package store

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
)

// ErrNotClaimable means the task is not queued: another worker has it, it was cancelled, or it does
// not exist.
var ErrNotClaimable = errors.New("task is not queued")

type Task struct {
	ID      string
	Type    string
	Payload json.RawMessage
	// Attempt is 1 for the first run.
	Attempt int
}

type Store struct {
	db *pgxpool.Pool
}

func New(db *pgxpool.Pool) *Store {
	return &Store{db: db}
}

// Claim marks a queued task as running. If a message is delivered to several workers, only one of
// them succeeds.
func (s *Store) Claim(ctx context.Context, id string) (Task, error) {
	var uuid pgtype.UUID
	if err := uuid.Scan(id); err != nil {
		return Task{}, ErrNotClaimable
	}

	var t Task
	err := s.db.QueryRow(ctx, `
		update tasks
		set status = 'RUNNING', attempt = attempt + 1, started_at = now(), error = null
		where id = $1 and status = 'QUEUED'
		returning id::text, type, payload, attempt`, uuid,
	).Scan(&t.ID, &t.Type, &t.Payload, &t.Attempt)

	if errors.Is(err, pgx.ErrNoRows) {
		return Task{}, ErrNotClaimable
	}
	if err != nil {
		return Task{}, fmt.Errorf("claim task %s: %w", id, err)
	}
	return t, nil
}
