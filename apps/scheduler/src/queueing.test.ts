import { createPool, type Pool } from '@pulse/db';
import { createTestDatabase, type TestDatabase } from '@pulse/db/testing';
import {
  CHANGES_CHANNEL,
  CONSUMER_GROUP,
  streamKey,
  TASK_PRIORITIES,
  type TaskPriority,
} from '@pulse/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { dispatchDueTasks } from './dispatch.js';
import { announceChange, createRedis, type Redis } from './redis.js';
import { resendLostTasks } from './resend.js';

// A separate Redis database, so tests never touch real queues.
const REDIS_URL = process.env.TEST_REDIS_URL ?? 'redis://127.0.0.1:6379/15';
const RESEND_AFTER_MS = 60_000;

let db: TestDatabase;
let pool: Pool;
let redis: Redis;

beforeAll(async () => {
  db = await createTestDatabase();
  const fail = (error: Error) => {
    throw error;
  };
  pool = createPool(db.url, fail);
  redis = createRedis(REDIS_URL, fail);
  await redis.connect();
});

afterAll(async () => {
  redis.destroy();
  await pool.end();
  await db.drop();
});

beforeEach(async () => {
  await pool.query('truncate tasks cascade');
  await redis.flushDb();
});

interface TaskFields {
  status?: string;
  priority?: TaskPriority;
  run_at?: string;
  queued_at?: string;
}

/** Times are PostgreSQL intervals relative to now. */
async function addTask(fields: TaskFields = {}): Promise<string> {
  const { rows } = await pool.query<{ id: string }>(
    `insert into tasks (type, status, priority, run_at, queued_at)
     values ('echo', $1, $2, now() + $3::interval, now() + $4::interval) returning id`,
    [
      fields.status ?? 'PENDING',
      fields.priority ?? 'default',
      fields.run_at ?? '0',
      fields.queued_at ?? null,
    ],
  );
  return rows[0]!.id;
}

async function messages(priority: TaskPriority = 'default'): Promise<string[]> {
  const entries = await redis.xRange(streamKey(priority), '-', '+');
  return (entries ?? []).map(({ message }) => message.task_id!);
}

describe('dispatchDueTasks', () => {
  test('queues due tasks on the stream for their priority', async () => {
    const ids = new Map<TaskPriority, string>();
    for (const priority of TASK_PRIORITIES) ids.set(priority, await addTask({ priority }));
    const retrying = await addTask({ status: 'RETRYING', run_at: '-1 minute' });

    expect(await dispatchDueTasks(pool, redis)).toBe(4);
    expect(await messages('high')).toEqual([ids.get('high')]);
    expect((await messages('default')).sort()).toEqual([ids.get('default'), retrying].sort());
    expect(await messages('low')).toEqual([ids.get('low')]);

    const { rows } = await pool.query(
      "select 1 from tasks where status = 'QUEUED' and queued_at is not null",
    );
    expect(rows).toHaveLength(4);
  });

  test('leaves other tasks alone', async () => {
    await addTask({ run_at: '1 hour' });
    for (const status of ['BLOCKED', 'QUEUED', 'RUNNING', 'COMPLETED', 'CANCELLED']) {
      await addTask({ status });
    }
    expect(await dispatchDueTasks(pool, redis)).toBe(0);
    expect(await messages()).toEqual([]);
  });

  test('queues each task once when several schedulers run', async () => {
    await pool.query("insert into tasks (type) select 'echo' from generate_series(1, 1200)");
    const counts = await Promise.all([
      dispatchDueTasks(pool, redis),
      dispatchDueTasks(pool, redis),
      dispatchDueTasks(pool, redis),
    ]);

    expect(counts.reduce((sum, count) => sum + count)).toBe(1200);
    const sent = await messages();
    expect(sent).toHaveLength(1200);
    expect(new Set(sent).size).toBe(1200);
  });

  test('does not change tasks while Redis is unreachable', async () => {
    await addTask();
    const offline = createRedis('redis://127.0.0.1:1', () => undefined);
    await expect(dispatchDueTasks(pool, offline)).rejects.toThrow();
    const { rows } = await pool.query("select 1 from tasks where status = 'PENDING'");
    expect(rows).toHaveLength(1);
  });
});

describe('announceChange', () => {
  test('sends a message', async () => {
    const subscriber = redis.duplicate();
    await subscriber.connect();
    try {
      const received = new Promise((resolve) => {
        void subscriber.subscribe(CHANGES_CHANNEL, resolve).then(() => announceChange(redis));
      });
      expect(await received).toBe('');
    } finally {
      subscriber.destroy();
    }
  });

  test('ignores a Redis outage', async () => {
    await announceChange(createRedis('redis://127.0.0.1:1', () => undefined));
  });
});

describe('resendLostTasks', () => {
  const resend = () => resendLostTasks(pool, redis, RESEND_AFTER_MS);

  test('sends a lost task again, once', async () => {
    const lost = await addTask({ status: 'QUEUED', queued_at: '-2 minutes' });
    await addTask({ status: 'QUEUED', queued_at: '-10 seconds' });
    await addTask({ status: 'RUNNING', queued_at: '-2 minutes' });

    expect(await resend()).toBe(1);
    expect(await resend()).toBe(0);
    expect(await messages()).toEqual([lost]);
  });

  test('does not send tasks again while they wait in a backlog', async () => {
    const id = await addTask({ status: 'QUEUED', queued_at: '-10 minutes' });
    const sentAt = `${Date.now() - 600_000}-0`;
    await redis.xAdd(streamKey('default'), sentAt, { task_id: id });

    expect(await resend()).toBe(0);

    await redis.xGroupCreate(streamKey('default'), CONSUMER_GROUP, '0');
    expect(await resend()).toBe(0);
  });

  test('finds a lost task behind newer waiting ones', async () => {
    const lost = await addTask({ status: 'QUEUED', queued_at: '-10 minutes' });
    const waiting = await addTask({ status: 'QUEUED', queued_at: '-5 minutes' });
    const sentAt = `${Date.now() - 300_000}-0`;
    await redis.xAdd(streamKey('default'), sentAt, { task_id: waiting });

    expect(await resend()).toBe(1);
    expect(await messages()).toEqual([waiting, lost]);
  });

  test('sends a task again if a worker took its message but never started it', async () => {
    const id = await addTask({ status: 'QUEUED', queued_at: '-10 minutes' });
    const key = streamKey('default');
    await redis.xAdd(key, `${Date.now() - 600_000}-0`, { task_id: id });
    await redis.xGroupCreate(key, CONSUMER_GROUP, '0');
    await redis.xReadGroup(CONSUMER_GROUP, 'crashed', { key, id: '>' });

    expect(await resend()).toBe(1);
  });
});
