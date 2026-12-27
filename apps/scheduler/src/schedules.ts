import { transaction, type Pool, type PoolClient } from '@pulse/db';
import { nextRun } from '@pulse/shared';

const BATCH_SIZE = 100;

/** A run that is later than this counts as missed. */
const MISSED_AFTER_MS = 60_000;

interface DueSchedule {
  id: string;
  cron: string;
  timezone: string;
  missed_runs: 'run_once' | 'skip';
  next_run_at: Date;
  now: Date;
}

/**
 * Creates a task for every schedule that is due, and returns how many it created.
 *
 * If runs were missed, for example while no scheduler was running, the schedule's policy decides
 * whether to create one task for all of them or none.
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
    `select id, cron, timezone, missed_runs, next_run_at, now() as now from schedules
     where next_run_at <= now() and paused_at is null
     order by next_run_at
     limit $1
     for update skip locked`,
    [BATCH_SIZE],
  );
  if (due.length === 0) return { due: 0, created: 0 };
  const idsToRun = due
    .filter(
      ({ missed_runs, next_run_at, now }) =>
        missed_runs === 'run_once' || now.getTime() - next_run_at.getTime() <= MISSED_AFTER_MS,
    )
    .map(({ id }) => id);

  const { rowCount: created } = await client.query(
    `insert into tasks (
       type, payload, priority, max_attempts, timeout_seconds, schedule_id, scheduled_for
     )
     select task_type, payload, priority, max_attempts, timeout_seconds, id, next_run_at
     from schedules where id = any($1)
     on conflict (schedule_id, scheduled_for) do nothing`,
    [idsToRun],
  );
  await client.query(
    `update schedules set
       last_run_at = case when schedules.id = any($3) then next_run_at else last_run_at end,
       next_run_at = following.run_at
     from unnest($1::uuid[], $2::timestamptz[]) as following (id, run_at)
     where schedules.id = following.id`,
    [
      due.map(({ id }) => id),
      due.map(({ cron, timezone, now }) => nextRun(cron, timezone, now)),
      idsToRun,
    ],
  );
  return { due: due.length, created: created ?? 0 };
}
