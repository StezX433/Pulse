import type { Pool } from '@pulse/db';

const BATCH_SIZE = 500;

/**
 * Ends attempts whose lease has expired, because their worker crashed or lost its connection. The
 * tasks are retried at once if they have attempts left, so a task that always crashes its worker
 * cannot do so forever. If someone had asked to cancel a task, it is cancelled instead. Returns how
 * many there were.
 */
export async function recoverAbandonedTasks(pool: Pool): Promise<number> {
  let total = 0;
  for (;;) {
    const { rowCount } = await pool.query(
      `with abandoned as (
         select id, status_after_failure(tasks, false) as next_status from tasks
         where status = 'RUNNING' and lease_expires_at < now()
         order by lease_expires_at
         limit $1
         for update skip locked
       )
       update tasks set
         status = next_status,
         error = case when next_status <> 'CANCELLED'
           then 'Worker ' || coalesce(worker_id, 'unknown') || ' stopped responding'
         end,
         run_at = case when next_status = 'RETRYING' then now() else run_at end,
         finished_at = case when next_status = 'RETRYING' then null else now() end
       from abandoned where tasks.id = abandoned.id`,
      [BATCH_SIZE],
    );
    const count = rowCount ?? 0;
    total += count;
    if (count < BATCH_SIZE) return total;
  }
}
