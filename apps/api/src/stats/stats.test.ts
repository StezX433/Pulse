import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { startTestApi, type TestApi } from '../testing.js';

interface Period {
  completed: number;
  failed: number;
  retried: number;
  runMs: { p50: number; p95: number } | null;
  waitMs: { p50: number; p95: number } | null;
}

interface History {
  totals: Period;
  buckets: (Period & { start: string })[];
}

let api: TestApi;
beforeAll(async () => {
  api = await startTestApi();
});
afterAll(() => api.stop());
beforeEach(() => api.pool.query('truncate tasks cascade'));

/** Adds a task that waited for 1 second, then ran for `runSeconds` and ended `minutesAgo`. */
async function addOutcome(status: string, minutesAgo: number, runSeconds = 1) {
  await api.pool.query(
    `with task as (
       insert into tasks (type, status, queued_at, started_at, finished_at)
       select 'echo', $1, ended - ($3 + 1) * interval '1 second', ended - $3 * interval '1 second', ended
       from (select now() - $2 * interval '1 minute' as ended)
       returning id, finished_at
     )
     select id, finished_at from task`,
    [status, minutesAgo, runSeconds],
  );
  // The trigger recorded the event as happening now.
  await api.pool.query(
    `update task_events set created_at = finished_at from tasks
     where tasks.id = task_id and to_status = tasks.status`,
  );
}

const getHistory = async (range = '1h') =>
  (await api.call<History>({ url: `/stats/history?range=${range}` })).body;

test('counts current tasks by status', async () => {
  await api.pool.query(
    "insert into tasks (type, status) values ('echo', 'QUEUED'), ('echo', 'QUEUED'), ('echo', 'RUNNING')",
  );
  expect((await api.call({ url: '/stats/current' })).body).toEqual({
    BLOCKED: 0,
    PENDING: 0,
    QUEUED: 2,
    RUNNING: 1,
    RETRYING: 0,
    DEAD_LETTER: 0,
  });
});

test('counts outcomes and measures times over the range', async () => {
  await addOutcome('COMPLETED', 5, 2);
  await addOutcome('COMPLETED', 5, 4);
  await addOutcome('DEAD_LETTER', 10, 60);
  await addOutcome('RETRYING', 10);
  await addOutcome('CANCELLED', 10);
  await addOutcome('COMPLETED', 300, 100);

  const hour = await getHistory('1h');
  expect(hour.totals).toEqual({
    completed: 2,
    failed: 1,
    retried: 1,
    runMs: { p50: 3000, p95: 3900 },
    waitMs: { p50: 1000, p95: 1000 },
  });
  expect((await getHistory('24h')).totals.completed).toBe(3);
});

test.each([
  ['1h', 60, 60_000],
  ['24h', 48, 1_800_000],
  ['7d', 56, 10_800_000],
])('divides %s into equal parts, including empty ones', async (range, count, length) => {
  await addOutcome('COMPLETED', 0);
  const { buckets } = await getHistory(range);
  expect(buckets).toHaveLength(count);

  const starts = buckets.map(({ start }) => Date.parse(start));
  for (const [i, start] of starts.entries()) expect(start).toBe(starts[0]! + i * length);
  expect(starts.at(-1)! + length).toBeGreaterThan(Date.now() - 1_000);

  expect(buckets[0]).toMatchObject({ completed: 0, failed: 0, runMs: null });
  expect(buckets.reduce((sum, { completed }) => sum + completed, 0)).toBe(1);
});

test('works without any tasks, and rejects unknown ranges', async () => {
  expect((await getHistory()).totals).toEqual({
    completed: 0,
    failed: 0,
    retried: 0,
    runMs: null,
    waitMs: null,
  });
  expect((await api.call({ url: '/stats/history?range=1y' })).status).toBe(400);
});
