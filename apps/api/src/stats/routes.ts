import type { Pool } from '@pulse/db';
import type { TaskStatus } from '@pulse/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

/** Each range is divided into this many bars of this length. */
const RANGES = {
  '1h': { bucketMs: MINUTE_MS, count: 60 },
  '24h': { bucketMs: 30 * MINUTE_MS, count: 48 },
  '7d': { bucketMs: 3 * HOUR_MS, count: 56 },
} as const;

const querySchema = z.strictObject({ range: z.enum(['1h', '24h', '7d']).default('1h') });

/** Finished tasks are left out, except for those that need attention. */
const CURRENT_STATUSES = [
  'BLOCKED',
  'PENDING',
  'QUEUED',
  'RUNNING',
  'RETRYING',
  'DEAD_LETTER',
] as const satisfies TaskStatus[];

interface PeriodRow {
  /** Null for the row that covers the whole range. */
  start: Date | null;
  completed: number;
  failed: number;
  retried: number;
  /** The median and the 95th percentile. Null if no task completed. */
  run_ms: [number, number] | null;
  wait_ms: [number, number] | null;
}

function toPeriod(row: PeriodRow | undefined) {
  const percentiles = (values: [number, number] | null | undefined) =>
    values ? { p50: Math.round(values[0]), p95: Math.round(values[1]) } : null;
  return {
    completed: row?.completed ?? 0,
    /** Tasks that ran out of attempts, or could not be retried. */
    failed: row?.failed ?? 0,
    /** Attempts that failed but were followed by another. */
    retried: row?.retried ?? 0,
    /** How long completed tasks ran for, in their last attempt. */
    runMs: percentiles(row?.run_ms),
    /** How long they waited for a worker, once they were due. */
    waitMs: percentiles(row?.wait_ms),
  };
}

export function statsRoutes(app: FastifyInstance, pool: Pool) {
  /** How many tasks have each status now. Cheap enough to ask for often. */
  app.get('/stats/current', () => countCurrentTasks(pool));

  app.get('/stats/history', async (request) => {
    const { range } = querySchema.parse(request.query);
    return readHistory(pool, range);
  });
}

export async function countCurrentTasks(pool: Pool) {
  const { rows } = await pool.query<{ status: TaskStatus; count: number }>(
    'select status, count(*)::int as count from tasks where status = any($1) group by status',
    [CURRENT_STATUSES],
  );
  const counts = new Map(rows.map(({ status, count }) => [status, count]));
  return Object.fromEntries(
    CURRENT_STATUSES.map((status) => [status, counts.get(status) ?? 0]),
  ) as Record<(typeof CURRENT_STATUSES)[number], number>;
}

export async function readHistory(pool: Pool, range: keyof typeof RANGES) {
  const { bucketMs, count } = RANGES[range];
  // Whole buckets, of which the last one is still in progress.
  const latest = Math.floor(Date.now() / bucketMs) * bucketMs;
  const starts = Array.from({ length: count }, (_, i) => latest - (count - 1 - i) * bucketMs);

  const { rows } = await pool.query<PeriodRow>(
    `with outcomes as (
       select
         date_bin($2 * interval '1 millisecond', event.created_at, 'epoch') as start,
         to_status,
         extract(epoch from finished_at - started_at)::float8 * 1000 as run_ms,
         extract(epoch from started_at - queued_at)::float8 * 1000 as wait_ms
       from task_events as event join tasks on tasks.id = task_id
       where event.created_at >= $1 and to_status in ('COMPLETED', 'DEAD_LETTER', 'RETRYING')
     )
     select
       start,
       count(*) filter (where to_status = 'COMPLETED')::int as completed,
       count(*) filter (where to_status = 'DEAD_LETTER')::int as failed,
       count(*) filter (where to_status = 'RETRYING')::int as retried,
       percentile_cont(array[0.5, 0.95]) within group (order by run_ms)
         filter (where to_status = 'COMPLETED') as run_ms,
       percentile_cont(array[0.5, 0.95]) within group (order by wait_ms)
         filter (where to_status = 'COMPLETED') as wait_ms
     from outcomes group by grouping sets ((start), ())`,
    [new Date(starts[0]!), bucketMs],
  );
  const byStart = new Map(rows.map((row) => [row.start?.getTime(), row]));
  return {
    totals: toPeriod(byStart.get(undefined)),
    buckets: starts.map((start) => ({ start: new Date(start), ...toPeriod(byStart.get(start)) })),
  };
}
