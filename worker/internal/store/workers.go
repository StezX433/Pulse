package store

import (
	"context"
	"fmt"
	"time"
)

// Register adds this worker, and removes workers that have not been seen for a week.
func (s *Store) Register(ctx context.Context, concurrency int, lease time.Duration) error {
	_, err := s.db.Exec(ctx, "delete from workers where last_seen_at < now() - interval '7 days'")
	if err != nil {
		return fmt.Errorf("remove old workers: %w", err)
	}
	_, err = s.db.Exec(ctx,
		"insert into workers (id, concurrency, lease) values ($1, $2, $3)", s.worker, concurrency, lease)
	if err != nil {
		return fmt.Errorf("register worker: %w", err)
	}
	return nil
}

// Heartbeat records that this worker is alive.
func (s *Store) Heartbeat(ctx context.Context, runningTasks int) error {
	_, err := s.db.Exec(ctx,
		"update workers set last_seen_at = now(), running_tasks = $2 where id = $1", s.worker, runningTasks)
	if err != nil {
		return fmt.Errorf("send heartbeat: %w", err)
	}
	return nil
}

// Unregister records that this worker shut down normally.
func (s *Store) Unregister(ctx context.Context) error {
	_, err := s.db.Exec(ctx,
		"update workers set last_seen_at = now(), stopped_at = now(), running_tasks = 0 where id = $1", s.worker)
	if err != nil {
		return fmt.Errorf("unregister worker: %w", err)
	}
	return nil
}
