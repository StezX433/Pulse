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

type Renewal struct {
	CancelRequested bool
}

// RenewLeases extends the leases of the given attempts. Attempts that are no longer current are
// missing from the result.
func (s *Store) RenewLeases(
	ctx context.Context, attempts []Attempt, lease time.Duration,
) (map[Attempt]Renewal, error) {
	ids := make([]string, len(attempts))
	numbers := make([]int, len(attempts))
	for i, a := range attempts {
		ids[i], numbers[i] = a.TaskID, a.Number
	}

	rows, err := s.db.Query(ctx, `
		with held as (
			select tasks.id from tasks
			join unnest($1::uuid[], $2::int[]) as given (id, attempt)
				on tasks.id = given.id and tasks.attempt = given.attempt
			where tasks.status = 'RUNNING'
			-- Every query that locks several running tasks uses this order, so none can deadlock.
			order by tasks.id
			for update of tasks
		)
		update tasks set lease_expires_at = now() + $3
		from held where tasks.id = held.id
		returning tasks.id::text, tasks.attempt, tasks.cancel_requested_at is not null`,
		ids, numbers, lease)
	if err != nil {
		return nil, fmt.Errorf("renew leases: %w", err)
	}

	renewals := make(map[Attempt]Renewal, len(attempts))
	var a Attempt
	var r Renewal
	_, err = pgx.ForEachRow(rows, []any{&a.TaskID, &a.Number, &r.CancelRequested}, func() error {
		renewals[a] = r
		return nil
	})
	if err != nil {
		return nil, fmt.Errorf("renew leases: %w", err)
	}
	return renewals, nil
}
