import { createPool, type Pool } from '@pulse/db';
import { createTestDatabase, type TestDatabase } from '@pulse/db/testing';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { createMetrics } from './metrics.js';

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

test('reports the state of the queue and the workers', async () => {
  await pool.query(
    `insert into tasks (type, status, queued_at) values
       ('echo', 'QUEUED', now() - interval '90 seconds'), ('echo', 'QUEUED', now()),
       ('echo', 'COMPLETED', now() - interval '1 hour')`,
  );
  await pool.query(
    `insert into workers (id, concurrency, last_seen_at, stopped_at) values
       ('online', 1, now(), null), ('crashed', 1, now() - interval '1 minute', null), ('stopped', 1, now(), now())`,
  );
  const text = await createMetrics(pool).registry.metrics();
  expect(text).toContain('pulse_tasks{status="QUEUED"} 2');
  expect(text).toContain('pulse_tasks{status="RUNNING"} 0');
  expect(text).not.toContain('COMPLETED');
  expect(text).toContain('pulse_workers_online 1');
  const [, age] = /^pulse_queue_oldest_task_seconds (.+)$/m.exec(text)!;
  expect(Number(age)).toBeCloseTo(90, -1);
});

test('counts jobs and their errors', async () => {
  const metrics = createMetrics(pool);
  await metrics.observe('dispatch', () => Promise.resolve());
  const failure = metrics.observe('dispatch', () => Promise.reject(new Error('no database')));
  await expect(failure).rejects.toThrow('no database');
  metrics.countTasks('queued', 5);

  const text = await metrics.registry.metrics();
  expect(text).toContain('pulse_scheduler_job_errors_total{name="dispatch"} 1');
  expect(text).toContain('pulse_scheduler_job_duration_seconds_count{name="dispatch"} 2');
  expect(text).toContain('pulse_scheduler_tasks_total{action="queued"} 5');
});

test('still works while the database is unreachable', async () => {
  const offline = createPool('postgres://127.0.0.1:1/none', () => undefined);
  const text = await createMetrics(offline).registry.metrics();
  expect(text).toContain('process_resident_memory_bytes');
  expect(text).not.toMatch(/^pulse_workers_online /m);
  await offline.end();
});
