import { createPool, type Pool } from '@pulse/db';
import { createTestDatabase, type TestDatabase } from '@pulse/db/testing';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { runDueSchedules } from './schedules.js';

let db: TestDatabase;
let pool: Pool;

beforeAll(async () => {
  db = await createTestDatabase();
  pool = createPool(db.url, (error) => {
    throw error;
  });
});

afterAll(async () => {
  await pool.end();
  await db.drop();
});

beforeEach(async () => {
  await pool.query('truncate schedules, tasks cascade');
});

/** "due" is a PostgreSQL interval relative to now. */
async function addSchedule(name: string, due: string, cron = '0 9 * * *'): Promise<string> {
  const { rows } = await pool.query<{ id: string }>(
    `insert into schedules (
       name, cron, timezone, task_type, payload, priority, max_attempts, timeout_seconds,
       next_run_at
     )
     values ($1, $2, 'UTC', 'report', '{"kind": "finance"}', 'high', 5, 60, now() + $3::interval)
     returning id`,
    [name, cron, due],
  );
  return rows[0]!.id;
}

async function getSchedule(id: string) {
  const { rows } = await pool.query<{ next_run_at: Date; last_run_at: Date | null }>(
    'select next_run_at, last_run_at from schedules where id = $1',
    [id],
  );
  return rows[0]!;
}

test('creates a task and moves on to the next run', async () => {
  const id = await addSchedule('daily', '-1 second');
  const { next_run_at: due } = await getSchedule(id);

  expect(await runDueSchedules(pool)).toBe(1);
  const { rows } = await pool.query(
    `select type, payload, priority, max_attempts, timeout_seconds, status, schedule_id,
       scheduled_for
     from tasks`,
  );
  expect(rows).toEqual([
    {
      type: 'report',
      payload: { kind: 'finance' },
      priority: 'high',
      max_attempts: 5,
      timeout_seconds: 60,
      status: 'PENDING',
      schedule_id: id,
      scheduled_for: due,
    },
  ]);

  const after = await getSchedule(id);
  expect(after.last_run_at).toEqual(due);
  expect(after.next_run_at.toISOString()).toMatch(/T09:00:00.000Z$/);
  expect(after.next_run_at.getTime()).toBeGreaterThan(Date.now());
  expect(await runDueSchedules(pool)).toBe(0);
});

test('waits until a schedule is due', async () => {
  await addSchedule('later', '1 minute');
  expect(await runDueSchedules(pool)).toBe(0);
});

test('creates one task when many runs were missed', async () => {
  await addSchedule('every minute', '-3 hours', '* * * * *');
  expect(await runDueSchedules(pool)).toBe(1);
  expect(await runDueSchedules(pool)).toBe(0);
});

test('does not create a second task for the same run', async () => {
  const id = await addSchedule('daily', '-1 second');
  await runDueSchedules(pool);
  await pool.query('update schedules set next_run_at = last_run_at');

  expect(await runDueSchedules(pool)).toBe(0);
  expect((await pool.query('select 1 from tasks')).rowCount).toBe(1);
  expect((await getSchedule(id)).next_run_at.getTime()).toBeGreaterThan(Date.now());
});

test('skips missed runs if the schedule says so, but not runs that are only a little late', async () => {
  const missed = await addSchedule('missed', '-2 minutes');
  const late = await addSchedule('late', '-30 seconds');
  await pool.query("update schedules set missed_runs = 'skip'");

  expect(await runDueSchedules(pool)).toBe(1);
  expect((await pool.query('select schedule_id from tasks')).rows).toEqual([{ schedule_id: late }]);

  const { last_run_at, next_run_at } = await getSchedule(missed);
  expect(last_run_at).toBeNull();
  expect(next_run_at.getTime()).toBeGreaterThan(Date.now());
});

test('ignores paused schedules', async () => {
  await addSchedule('paused', '-1 second');
  await pool.query('update schedules set paused_at = now()');
  expect(await runDueSchedules(pool)).toBe(0);
});

test('two schedulers create each task once', async () => {
  await pool.query(`
    insert into schedules (
      name, cron, timezone, task_type, payload, priority, max_attempts, timeout_seconds, next_run_at
    )
    select 'schedule ' || n, '* * * * *', 'UTC', 'echo', '{}', 'default', 3, 300,
      now() - interval '1 second'
    from generate_series(1, 450) as n
  `);
  const counts = await Promise.all([runDueSchedules(pool), runDueSchedules(pool)]);

  expect(counts[0] + counts[1]).toBe(450);
  const { rows } = await pool.query(
    'select count(*)::int as tasks, count(distinct schedule_id)::int as schedules from tasks',
  );
  expect(rows).toEqual([{ tasks: 450, schedules: 450 }]);
});

test('a scheduler that crashes halfway leaves nothing behind', async () => {
  const id = await addSchedule('daily', '-1 second');
  const before = await getSchedule(id);

  // Fails after the task is created, but before the schedule moves on.
  await pool.query(`
    create function fail() returns trigger language plpgsql as $$ begin raise 'crash'; end $$;
    create trigger fail before update on schedules for each row execute function fail();
  `);
  try {
    await expect(runDueSchedules(pool)).rejects.toThrow('crash');
  } finally {
    await pool.query('drop function fail cascade');
  }
  expect((await pool.query('select 1 from tasks')).rowCount).toBe(0);
  expect(await getSchedule(id)).toEqual(before);

  expect(await runDueSchedules(pool)).toBe(1);
});
