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
	// Tries is how many attempts have counted towards the limit, including this one.
	Tries   int
	Timeout time.Duration
	// Waited is how long the task was in the queue.
	Waited time.Duration
}

type Store struct {
	db     *pgxpool.Pool
	worker string
}

// New returns a store that acts on behalf of the given worker.
func New(db *pgxpool.Pool, worker string) *Store {
	return &Store{db: db, worker: worker}
}

// Claim marks a queued task as running. If a message is delivered to several workers, only one of
// them succeeds. The task belongs to this worker until the lease expires.
func (s *Store) Claim(ctx context.Context, id string, lease time.Duration) (Task, error) {
	var uuid pgtype.UUID
	if err := uuid.Scan(id); err != nil {
		return Task{}, ErrNotClaimable
	}

	var t Task
	var timeoutSeconds int
	err := s.db.QueryRow(ctx, `
		update tasks
		set status = 'RUNNING', attempt = attempt + 1, worker_id = $2, started_at = now(),
			lease_expires_at = now() + $3, error = null
		where id = $1 and status = 'QUEUED'
		returning id::text, type, payload, attempt, attempt - uncounted_attempts,
			timeout_seconds, coalesce(greatest(now() - queued_at, '0'), '0')`, uuid, s.worker, lease,
	).Scan(&t.ID, &t.Type, &t.Payload, &t.Attempt, &t.Tries, &timeoutSeconds, &t.Waited)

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
	_, err := s.finish(ctx, t, `
		update tasks set status = 'COMPLETED', result = $3, finished_at = now()
		where id = $1 and attempt = $2 and status = 'RUNNING'
		returning status`, result)
	return err
}

// Fail records why an attempt failed, and returns the task's new status. If the task may be tried
// again, that happens after retryDelay. Permanent failures are not tried again. If someone asked to
// cancel the task, it is cancelled instead.
func (s *Store) Fail(
	ctx context.Context, t Task, reason string, permanent bool, retryDelay time.Duration,
) (status string, err error) {
	// PostgreSQL text cannot hold invalid UTF-8 or null characters.
	reason = strings.ReplaceAll(strings.ToValidUTF8(reason, "\uFFFD"), "\x00", "\uFFFD")
	return s.finish(ctx, t, `
		update tasks set
			status = next.status,
			error = case when next.status <> 'CANCELLED' then $3 end,
			run_at = case when next.status = 'RETRYING' then now() + $4 else run_at end,
			finished_at = case when next.status = 'RETRYING' then null else now() end
		from (
			select id, status_after_failure(tasks, $5) as status from tasks where id = $1 for update
		) as next
		where tasks.id = next.id and tasks.attempt = $2 and tasks.status = 'RUNNING'
		returning tasks.status`, reason, retryDelay, permanent)
}

func (s *Store) finish(ctx context.Context, t Task, query string, args ...any) (status string, err error) {
	err = s.db.QueryRow(ctx, query, append([]any{t.ID, t.Attempt}, args...)...).Scan(&status)

	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) && strings.HasPrefix(pgErr.Code, dataException) {
		return "", fmt.Errorf("%w: %s", ErrUnstorable, pgErr.Message)
	}
	if errors.Is(err, pgx.ErrNoRows) {
		return "", ErrStale
	}
	if err != nil {
		return "", fmt.Errorf("save outcome of task %s: %w", t.ID, err)
	}
	return status, nil
}

// Release gives back a task that the worker had to stop. It runs again soon, and the interrupted
// attempt does not count towards the limit.
func (s *Store) Release(ctx context.Context, t Task, reason string) (status string, err error) {
	return s.finish(ctx, t, `
		update tasks set
			status = case when cancel_requested_at is null then 'RETRYING' else 'CANCELLED' end,
			error = case when cancel_requested_at is null then $3 end,
			run_at = now(),
			finished_at = case when cancel_requested_at is not null then now() end,
			uncounted_attempts = uncounted_attempts + 1
		where id = $1 and attempt = $2 and status = 'RUNNING'
		returning status`, reason)
}
