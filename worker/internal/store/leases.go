package store

import (
	"context"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
)

// Attempt identifies one run of a task.
type Attempt struct {
	TaskID string
	Number int
}

// RenewLeases extends the leases of the given attempts, and returns those that are still current.
func (s *Store) RenewLeases(ctx context.Context, attempts []Attempt, lease time.Duration) (map[Attempt]bool, error) {
	ids := make([]string, len(attempts))
	numbers := make([]int, len(attempts))
	for i, a := range attempts {
		ids[i], numbers[i] = a.TaskID, a.Number
	}

	rows, err := s.db.Query(ctx, `
		update tasks set lease_expires_at = now() + $3
		from unnest($1::uuid[], $2::int[]) as held (id, attempt)
		where tasks.id = held.id and tasks.attempt = held.attempt and tasks.status = 'RUNNING'
		returning tasks.id::text, tasks.attempt`, ids, numbers, lease)
	if err != nil {
		return nil, fmt.Errorf("renew leases: %w", err)
	}
	current, err := pgx.CollectRows(rows, pgx.RowToStructByPos[Attempt])
	if err != nil {
		return nil, fmt.Errorf("renew leases: %w", err)
	}

	renewed := make(map[Attempt]bool, len(current))
	for _, a := range current {
		renewed[a] = true
	}
	return renewed, nil
}
