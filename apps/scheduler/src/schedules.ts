import { transaction, type Pool, type PoolClient } from '@pulse/db';
import { nextRun } from '@pulse/shared';

const BATCH_SIZE = 100;

interface DueSchedule {
  id: string;
  cron: string;
  timezone: string;
  now: Date;
}

/**
 * Creates a task for every schedule that is due, and returns how many it created.
 *
 * If several runs were missed, for example while no scheduler was running, only one task is created.
 */
export async function runDueSchedules(pool: Pool): Promise<number> {
  let total = 0;
  for (;;) {
    const { due, created } = await transaction(pool, runBatch);
    total += created;
    if (due < BATCH_SIZE) return total;
  }
}

async function runBatch(client: PoolClient): Promise<{ due: number; created: number }> {
  // The database clock is used throughout, so schedulers with different clocks agree.
  const { rows: due } = await client.query<DueSchedule>(
    `select id, cron, timezone, now() as now from schedules
     where next_run_at <= now()
     order by next_run_at
     limit $1
     for update skip locked`,
    [BATCH_SIZE],
  );
  if (due.length === 0) return { due: 0, created: 0 };
  const ids = due.map(({ id }) => id);

  const { rowCount: created } = await client.query(
    `insert into tasks (
       type, payload, priority, max_attempts, timeout_seconds, schedule_id, scheduled_for
     )
     select task_type, payload, priority, max_attempts, timeout_seconds, id, next_run_at
     from schedules where id = any($1)
     on conflict (schedule_id, scheduled_for) do nothing`,
    [ids],
  );
  await client.query(
    `update schedules set last_run_at = next_run_at, next_run_at = following.run_at
     from unnest($1::uuid[], $2::timestamptz[]) as following (id, run_at)
     where schedules.id = following.id`,
    [ids, due.map(({ cron, timezone, now }) => nextRun(cron, timezone, now))],
  );
  return { due: due.length, created: created ?? 0 };
}
