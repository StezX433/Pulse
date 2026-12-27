import { createPool, type Pool } from '@pulse/db';
import { createTestDatabase, type TestDatabase } from '@pulse/db/testing';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { recoverAbandonedTasks } from './recover.js';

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
  await pool.query('truncate tasks cascade');
});

async function addRunningTask(attempt: number, lease: string): Promise<void> {
  await pool.query(
    `insert into tasks (type, status, attempt, max_attempts, worker_id, lease_expires_at)
     values ('echo', 'RUNNING', $1, 3, 'w1', now() + $2::interval)`,
    [attempt, lease],
  );
}

async function tasks() {
  const { rows } = await pool.query(
    `select status, attempt, error, run_at <= now() as due, finished_at is not null as finished
     from tasks order by attempt`,
  );
  return rows as unknown[];
}

test('retries abandoned tasks until their attempts run out', async () => {
  await addRunningTask(1, '-1 second');
  await addRunningTask(3, '-1 second');

  expect(await recoverAbandonedTasks(pool)).toBe(2);
  const error = 'Worker w1 stopped responding';
  expect(await tasks()).toEqual([
    { status: 'RETRYING', attempt: 1, error, due: true, finished: false },
    { status: 'DEAD_LETTER', attempt: 3, error, due: true, finished: true },
  ]);
});

test('cancels an abandoned task if that was requested', async () => {
  await addRunningTask(1, '-1 second');
  await pool.query('update tasks set cancel_requested_at = now()');

  await recoverAbandonedTasks(pool);
  expect(await tasks()).toMatchObject([{ status: 'CANCELLED', error: null, finished: true }]);
});

test('leaves tasks with a valid lease alone', async () => {
  await addRunningTask(1, '10 seconds');
  expect(await recoverAbandonedTasks(pool)).toBe(0);
});

test('recovers each task once when several schedulers run', async () => {
  await pool.query(
    `insert into tasks (type, status, attempt, lease_expires_at)
     select 'echo', 'RUNNING', 1, now() - interval '1 second' from generate_series(1, 1200)`,
  );
  const counts = await Promise.all([recoverAbandonedTasks(pool), recoverAbandonedTasks(pool)]);
  expect(counts[0] + counts[1]).toBe(1200);
});
