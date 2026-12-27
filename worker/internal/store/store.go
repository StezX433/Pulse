// Package store reads and updates tasks in PostgreSQL.
package store

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
)

var (
	// ErrNotClaimable means the task is not queued: another worker has it, it was cancelled, or it
	// does not exist.
	ErrNotClaimable = errors.New("task is not queued")
	// ErrStale means this attempt is no longer the current one, so its outcome was not saved.
	ErrStale = errors.New("attempt is no longer current")
	// ErrUnstorable means PostgreSQL cannot store the result, for example because its text contains
	// a null character.
	ErrUnstorable = errors.New("result cannot be stored")
)

// dataException is the PostgreSQL error class for values that are not valid.
const dataException = "22"

type Task struct {
	ID      string
	Type    string
	Payload json.RawMessage
	// Attempt is 1 for the first run.
	Attempt int
	Timeout time.Duration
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
	var timeoutSeconds int
	err := s.db.QueryRow(ctx, `
		update tasks
		set status = 'RUNNING', attempt = attempt + 1, started_at = now(), error = null
		where id = $1 and status = 'QUEUED'
		returning id::text, type, payload, attempt, timeout_seconds`, uuid,
	).Scan(&t.ID, &t.Type, &t.Payload, &t.Attempt, &timeoutSeconds)

	if errors.Is(err, pgx.ErrNoRows) {
		return Task{}, ErrNotClaimable
	}
	if err != nil {
		return Task{}, fmt.Errorf("claim task %s: %w", id, err)
	}
	t.Timeout = time.Duration(timeoutSeconds) * time.Second
	return t, nil
}

// Complete saves the result of a successful attempt.
func (s *Store) Complete(ctx context.Context, t Task, result json.RawMessage) error {
	return s.finish(ctx, t, `
		update tasks set status = 'COMPLETED', result = $3, finished_at = now()
		where id = $1 and attempt = $2 and status = 'RUNNING'`, result)
}

// Fail records why a task failed.
func (s *Store) Fail(ctx context.Context, t Task, reason string) error {
	// PostgreSQL text cannot hold invalid UTF-8 or null characters.
	reason = strings.ReplaceAll(strings.ToValidUTF8(reason, "\uFFFD"), "\x00", "\uFFFD")
	return s.finish(ctx, t, `
		update tasks set status = 'DEAD_LETTER', error = $3, finished_at = now()
		where id = $1 and attempt = $2 and status = 'RUNNING'`, reason)
}

func (s *Store) finish(ctx context.Context, t Task, query string, outcome any) error {
	tag, err := s.db.Exec(ctx, query, t.ID, t.Attempt, outcome)

	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) && strings.HasPrefix(pgErr.Code, dataException) {
		return fmt.Errorf("%w: %s", ErrUnstorable, pgErr.Message)
	}
	if err != nil {
		return fmt.Errorf("save outcome of task %s: %w", t.ID, err)
	}
	if tag.RowsAffected() == 0 {
		return ErrStale
	}
	return nil
}
