import { createPool, type Pool } from '@pulse/db';
import { createTestDatabase, type TestDatabase } from '@pulse/db/testing';
import type { TaskStatus } from '@pulse/shared';
import type { FastifyInstance, InjectOptions } from 'fastify';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { buildApp } from './app.js';
import { createApiKey, revokeApiKey } from './auth/keys.js';

let db: TestDatabase;
let pool: Pool;
let app: FastifyInstance;
let apiKey: string;

beforeAll(async () => {
  db = await createTestDatabase();
  pool = createPool(db.url, (error) => {
    throw error;
  });
  app = buildApp({ pool });
  apiKey = (await createApiKey(pool, 'test')).key;
});

afterAll(async () => {
  await app.close();
  await pool.end();
  await db.drop();
});

beforeEach(async () => {
  await pool.query('truncate tasks cascade');
});

interface TaskBody {
  id: string;
  status: TaskStatus;
  [field: string]: unknown;
}

interface ErrorBody {
  error: { code: string; issues?: { path: string }[] };
}

async function call<T>(options: InjectOptions) {
  const response = await app.inject({
    ...options,
    headers: { authorization: `Bearer ${apiKey}`, ...options.headers },
  });
  return { status: response.statusCode, body: response.json<T>() };
}

const create = <T = TaskBody>(payload: object, headers = {}) =>
  call<T>({ method: 'POST', url: '/tasks', payload, headers });

const get = <T = TaskBody>(url: string) => call<T>({ method: 'GET', url });

const cancel = <T = TaskBody>(id: string) =>
  call<T>({ method: 'POST', url: `/tasks/${id}/cancel` });

const setStatus = (id: string, status: TaskStatus) =>
  pool.query('update tasks set status = $2 where id = $1', [id, status]);

describe('authentication', () => {
  test.each([
    ['no header', ''],
    ['the wrong scheme', 'Basic abc'],
    ['an unknown key', 'Bearer pulse_unknown'],
  ])('rejects %s', async (_case, authorization) => {
    const { status, body } = await call<ErrorBody>({ url: '/tasks', headers: { authorization } });
    expect(status).toBe(401);
    expect(body.error.code).toBe('unauthorized');
  });

  test('rejects a revoked key', async () => {
    const { id, key } = await createApiKey(pool, 'temporary');
    const headers = { authorization: `Bearer ${key}` };
    expect((await call({ url: '/tasks', headers })).status).toBe(200);

    expect(await revokeApiKey(pool, id)).toBe(true);
    expect((await call({ url: '/tasks', headers })).status).toBe(401);
  });

  test('does not store the key itself', async () => {
    const { rows } = await pool.query<{ row: string }>(
      'select api_keys::text as row from api_keys',
    );
    expect(rows.length).toBeGreaterThan(0);
    for (const { row } of rows) expect(row).not.toContain(apiKey);
  });

  test('is not needed for the health check', async () => {
    const response = await app.inject('/health');
    expect(response.json()).toEqual({ status: 'ok' });
  });
});

describe('POST /tasks', () => {
  test('applies defaults', async () => {
    const { status, body } = await create({ type: 'echo' });
    expect(status).toBe(201);
    expect(body).toMatchObject({
      type: 'echo',
      payload: {},
      priority: 'default',
      status: 'PENDING',
      attempt: 0,
      maxAttempts: 3,
      timeoutSeconds: 300,
      result: null,
    });
    expect(body.runAt).toBe(body.createdAt);
  });

  test('stores every option', async () => {
    const { body } = await create({
      type: 'reports.daily',
      payload: { nested: { list: [1, 'two', null] } },
      priority: 'high',
      runAt: '2030-01-01T09:00:00+05:30',
      maxAttempts: 5,
      timeoutSeconds: 60,
    });
    expect(body).toMatchObject({
      type: 'reports.daily',
      payload: { nested: { list: [1, 'two', null] } },
      priority: 'high',
      runAt: '2030-01-01T03:30:00.000Z',
      maxAttempts: 5,
      timeoutSeconds: 60,
    });
  });

  test.each([
    ['type', {}],
    ['type', { type: 'Not Valid' }],
    ['payload', { type: 'echo', payload: [1] }],
    ['priority', { type: 'echo', priority: 'urgent' }],
    ['runAt', { type: 'echo', runAt: 'tomorrow' }],
    ['runAt', { type: 'echo', runAt: '2030-02-30T00:00:00Z' }],
    ['maxAttempts', { type: 'echo', maxAttempts: 0 }],
    ['maxAttempts', { type: 'echo', maxAttempts: '3' }],
    ['timeoutSeconds', { type: 'echo', timeoutSeconds: 1.5 }],
    ['', { type: 'echo', unknown: true }],
  ])('rejects an invalid field: %j in %j', async (path, payload) => {
    const { status, body } = await create<ErrorBody>(payload);
    expect(status).toBe(400);
    expect(body.error.issues?.map((issue) => issue.path)).toEqual([path]);
  });

  test('rejects malformed JSON', async () => {
    const { status } = await call({
      method: 'POST',
      url: '/tasks',
      payload: '{"type":',
      headers: { 'content-type': 'application/json' },
    });
    expect(status).toBe(400);
  });

  test.each(['\u0000', '\ud800'])('rejects text PostgreSQL cannot store: %j', async (text) => {
    const { status, body } = await create<ErrorBody>({ type: 'echo', payload: { text } });
    expect(status).toBe(400);
    expect(body.error.code).toBe('invalid_payload');
  });
});

describe('idempotency keys', () => {
  test('return the original task when a request is repeated', async () => {
    const headers = { 'idempotency-key': randomUUID() };
    const first = await create({ type: 'pay', payload: { a: 1, b: 2 } }, headers);
    const second = await create({ payload: { b: 2, a: 1 }, type: 'pay' }, headers);

    expect([first.status, second.status]).toEqual([201, 200]);
    expect(second.body).toEqual(first.body);
  });

  test('cannot be reused for a different request', async () => {
    const headers = { 'idempotency-key': randomUUID() };
    await create({ type: 'pay', payload: { amount: 1 } }, headers);
    const { status, body } = await create<ErrorBody>(
      { type: 'pay', payload: { amount: 2 } },
      headers,
    );
    expect(status).toBe(422);
    expect(body.error.code).toBe('idempotency_key_reused');
  });

  test('create one task when requests arrive together', async () => {
    const headers = { 'idempotency-key': randomUUID() };
    const responses = await Promise.all(
      Array.from({ length: 10 }, () => create({ type: 'pay' }, headers)),
    );
    expect(responses.filter(({ status }) => status === 201)).toHaveLength(1);
    expect(new Set(responses.map(({ body }) => body.id)).size).toBe(1);
  });
});

describe('GET /tasks/:id', () => {
  test('returns the task with its history', async () => {
    const created = await create({ type: 'echo' });
    await setStatus(created.body.id, 'QUEUED');

    const { status, body } = await get(`/tasks/${created.body.id}`);
    expect(status).toBe(200);
    expect(body.events).toMatchObject([
      { from: null, to: 'PENDING' },
      { from: 'PENDING', to: 'QUEUED' },
    ]);
  });

  test('handles unknown and malformed IDs', async () => {
    expect((await get(`/tasks/${randomUUID()}`)).status).toBe(404);
    expect((await get('/tasks/123')).status).toBe(400);
  });
});

describe('GET /tasks', () => {
  interface Page {
    items: TaskBody[];
    nextCursor: string | null;
  }

  test('pages through every task once, newest first, even with equal timestamps', async () => {
    await pool.query(`
      insert into tasks (type, created_at)
      select 'echo', '2030-01-01'::timestamptz + (n / 3) * interval '1 microsecond'
      from generate_series(1, 25) as n
    `);
    const expected = await pool.query<{ id: string }>(
      'select id from tasks order by created_at desc, id desc',
    );

    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const url: string = `/tasks?limit=10${cursor ? `&cursor=${cursor}` : ''}`;
      const { body } = await get<Page>(url);
      seen.push(...body.items.map((task) => task.id));
      cursor = body.nextCursor;
    } while (cursor);

    expect(seen).toEqual(expected.rows.map((row) => row.id));
  });

  test('has no next page when the last page is full', async () => {
    await create({ type: 'echo' });
    await create({ type: 'echo' });
    expect((await get<Page>('/tasks?limit=2')).body.nextCursor).toBeNull();
  });

  test('combines filters', async () => {
    const match = await create({ type: 'email', priority: 'high' });
    await create({ type: 'email', priority: 'low' });
    await create({ type: 'echo', priority: 'high' });
    const cancelled = await create({ type: 'email', priority: 'high' });
    await cancel(cancelled.body.id);

    const { body } = await get<Page>('/tasks?type=email&priority=high&status=PENDING');
    expect(body.items.map((task) => task.id)).toEqual([match.body.id]);
  });

  test('leaves out payloads', async () => {
    await create({ type: 'echo', payload: { large: true } });
    const { body } = await get<Page>('/tasks');
    expect(body.items[0]).not.toHaveProperty('payload');
  });

  test.each(['status=DONE', 'limit=0', 'limit=101', 'cursor=abc', 'sort=type'])(
    'rejects ?%s',
    async (query) => {
      expect((await get(`/tasks?${query}`)).status).toBe(400);
    },
  );

  test('rejects an unknown cursor', async () => {
    const { status, body } = await get<ErrorBody>(`/tasks?cursor=${randomUUID()}`);
    expect(status).toBe(400);
    expect(body.error.code).toBe('invalid_cursor');
  });
});

describe('POST /tasks/:id/cancel', () => {
  test.each<TaskStatus>(['BLOCKED', 'PENDING', 'QUEUED', 'RETRYING'])(
    'cancels a %s task, and can be repeated',
    async (from) => {
      const { id } = (await create({ type: 'echo' })).body;
      await setStatus(id, from);

      const first = await cancel(id);
      expect(first.status).toBe(200);
      expect(first.body.status).toBe('CANCELLED');
      expect(first.body.finishedAt).not.toBeNull();
      expect(await cancel(id)).toEqual(first);
    },
  );

  test('asks the worker to stop a running task', async () => {
    const { id } = (await create({ type: 'echo' })).body;
    await setStatus(id, 'RUNNING');

    const first = await cancel(id);
    expect(first.status).toBe(202);
    expect(first.body).toMatchObject({ status: 'RUNNING', finishedAt: null });
    expect(first.body.cancelRequestedAt).not.toBeNull();

    const second = await cancel(id);
    expect(second.status).toBe(202);
    expect(second.body.cancelRequestedAt).toBe(first.body.cancelRequestedAt);
  });

  test.each<TaskStatus>(['COMPLETED', 'DEAD_LETTER', 'SKIPPED'])(
    'refuses to cancel a %s task',
    async (from) => {
      const { id } = (await create({ type: 'echo' })).body;
      await setStatus(id, from);

      const { status, body } = await cancel<ErrorBody>(id);
      expect(status).toBe(409);
      expect(body.error.code).toBe('task_not_cancellable');
      expect((await get(`/tasks/${id}`)).body.status).toBe(from);
    },
  );

  test('returns 404 for an unknown task', async () => {
    expect((await cancel(randomUUID())).status).toBe(404);
  });
});

describe('POST /tasks/:id/replay', () => {
  const replay = <T = TaskBody>(id: string) =>
    call<T>({ method: 'POST', url: `/tasks/${id}/replay` });

  test('queues a dead-letter task again with a full set of attempts', async () => {
    const { id } = (await create({ type: 'echo', maxAttempts: 2 })).body;
    await pool.query(
      `update tasks set status = 'DEAD_LETTER', attempt = 2, error = 'failed',
         finished_at = now(), run_at = now() - interval '1 day'`,
    );

    const { status, body } = await replay(id);
    expect(status).toBe(200);
    expect(body).toMatchObject({ status: 'PENDING', attempt: 2, error: null, finishedAt: null });
    expect(Date.parse(body.runAt as string)).toBeGreaterThan(Date.now() - 60_000);

    const nextFailure = async (attempt: number) => {
      const { rows } = await pool.query<{ status: string }>(
        `with failed as (update tasks set attempt = $1 returning tasks.*)
         select status_after_failure(failed, false) as status from failed`,
        [attempt],
      );
      return rows[0]!.status;
    };
    expect(await nextFailure(3)).toBe('RETRYING');
    expect(await nextFailure(4)).toBe('DEAD_LETTER');
  });

  test('refuses other tasks', async () => {
    const { id } = (await create({ type: 'echo' })).body;
    const { status, body } = await replay<ErrorBody>(id);
    expect(status).toBe(409);
    expect(body.error.code).toBe('task_not_replayable');
    expect((await replay(randomUUID())).status).toBe(404);
  });
});
