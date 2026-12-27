import type { Pool } from '@pulse/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { startTestApi, type ErrorBody, type TestApi } from './testing.js';

let api: TestApi;
let pool: Pool;

beforeAll(async () => {
  api = await startTestApi();
  ({ pool } = api);
});

afterAll(() => api.stop());

beforeEach(async () => {
  await pool.query('truncate schedules, tasks cascade');
});

interface Schedule {
  id: string;
  nextRunAt: string | null;
  [field: string]: unknown;
}

const create = <T = Schedule>(payload: object) =>
  api.call<T>({ method: 'POST', url: '/schedules', payload });
const change = <T = Schedule>(id: string, payload: object) =>
  api.call<T>({ method: 'PATCH', url: `/schedules/${id}`, payload });
const get = <T = Schedule>(id: string) => api.call<T>({ method: 'GET', url: `/schedules/${id}` });
const remove = (id: string) => api.call<ErrorBody>({ method: 'DELETE', url: `/schedules/${id}` });

const report = {
  name: 'Daily report',
  cron: '0 9 * * *',
  timezone: 'Asia/Kolkata',
  task: { type: 'report', payload: { kind: 'finance' }, priority: 'high' },
};

describe('POST /schedules', () => {
  test('stores the schedule and works out its next run', async () => {
    const { status, body } = await create(report);
    expect(status).toBe(201);
    expect(body).toMatchObject({
      ...report,
      task: { ...report.task, maxAttempts: 3, timeoutSeconds: 300 },
      lastRunAt: null,
      pausedAt: null,
      missedRuns: 'run_once',
    });
    // 9:00 in India is 3:30 UTC.
    expect(body.nextRunAt).toMatch(/T03:30:00.000Z$/);
    const wait = Date.parse(body.nextRunAt!) - Date.now();
    expect(wait).toBeGreaterThan(0);
    expect(wait).toBeLessThanOrEqual(24 * 60 * 60 * 1000);
    expect((await get(body.id)).body).toEqual(body);
  });

  test.each([
    ['cron', { cron: '61 * * * *' }],
    ['cron', { cron: '* * * * * *' }],
    ['timezone', { timezone: 'Mars/Base' }],
    ['missedRuns', { missedRuns: 'run_all' }],
    ['name', { name: '  ' }],
    ['name', { name: 'a\u0000b' }],
    ['task.type', { task: {} }],
    ['task', { task: { type: 'echo', runAt: '2030-01-01T00:00:00Z' } }],
  ])('rejects an invalid field: %s in %j', async (path, fields) => {
    const { status, body } = await create<ErrorBody>({ ...report, ...fields });
    expect(status).toBe(400);
    expect(body.error.issues?.map((issue) => issue.path)).toEqual([path]);
  });

  test('explains what is wrong with a cron expression', async () => {
    const { body } = await create<ErrorBody>({ ...report, cron: '0 0 30 2 *' });
    expect(body.error.issues?.[0]?.message).toBe('This expression never matches a date');
  });

  test('rejects a name that is taken, and text that cannot be stored', async () => {
    await create(report);
    const taken = await create<ErrorBody>(report);
    expect([taken.status, taken.body.error.code]).toEqual([409, 'schedule_name_taken']);

    const task = { type: 'echo', payload: { text: '\u0000' } };
    const unstorable = await create<ErrorBody>({ ...report, name: 'Other', task });
    expect([unstorable.status, unstorable.body.error.code]).toEqual([400, 'invalid_payload']);
  });
});

test('GET /schedules lists schedules by name', async () => {
  await create({ ...report, name: 'b' });
  await create({ ...report, name: 'a' });
  const { body } = await api.call<{ items: Schedule[] }>({ url: '/schedules' });
  expect(body.items.map(({ name }) => name)).toEqual(['a', 'b']);
});

describe('PATCH /schedules/:id', () => {
  test('changes only the given fields', async () => {
    const { body: before } = await create(report);
    const { status, body } = await change(before.id, { name: 'Renamed' });
    expect(status).toBe(200);
    expect(body).toEqual({ ...before, name: 'Renamed', updatedAt: body.updatedAt });
  });

  test('works out the next run again when the timing changes, and only then', async () => {
    const { id } = (await create(report)).body;
    await pool.query("update schedules set next_run_at = '2020-01-01'");

    const renamed = await change(id, { name: 'Renamed' });
    expect(renamed.body.nextRunAt).toBe('2020-01-01T00:00:00.000Z');

    const moved = await change(id, { timezone: 'UTC' });
    expect(moved.body.nextRunAt).toMatch(/T09:00:00.000Z$/);
    expect(Date.parse(moved.body.nextRunAt!)).toBeGreaterThan(Date.now());
  });

  test('replaces the task as a whole', async () => {
    const { id } = (await create(report)).body;
    const { body } = await change(id, { task: { type: 'echo' } });
    expect(body.task).toEqual({
      type: 'echo',
      payload: {},
      priority: 'default',
      maxAttempts: 3,
      timeoutSeconds: 300,
    });
  });

  test('rejects bad changes and leaves the schedule as it was', async () => {
    const { body: before } = await create(report);
    await create({ ...report, name: 'Taken' });
    expect((await change(before.id, { cron: 'nope' })).status).toBe(400);
    expect((await change(before.id, { id: randomUUID() })).status).toBe(400);
    expect((await change(before.id, { name: 'Taken', cron: '0 1 * * *' })).status).toBe(409);
    expect((await get(before.id)).body).toEqual(before);
  });
});

test('the missed-run policy can be changed', async () => {
  const { id } = (await create({ ...report, missedRuns: 'skip' })).body;
  expect((await change(id, { name: 'Renamed' })).body.missedRuns).toBe('skip');
  expect((await change(id, { missedRuns: 'run_once' })).body.missedRuns).toBe('run_once');
});

test('a schedule can be paused, and resumes from its next run', async () => {
  const { body: before } = await create(report);
  const post = (action: string) =>
    api.call<Schedule>({ method: 'POST', url: `/schedules/${before.id}/${action}` });

  const paused = await post('pause');
  expect(paused.body.pausedAt).not.toBeNull();
  expect(paused.body.nextRunAt).toBeNull();
  expect((await post('pause')).body.pausedAt).toBe(paused.body.pausedAt);

  // A run comes and goes during the pause.
  await pool.query("update schedules set next_run_at = now() - interval '2 days'");
  const resumed = await post('resume');
  expect(resumed.body).toMatchObject({ pausedAt: null, nextRunAt: before.nextRunAt });
  expect((await post('resume')).body).toEqual(resumed.body);
});

test('DELETE /schedules/:id keeps the tasks it created', async () => {
  const { id } = (await create(report)).body;
  await pool.query("insert into tasks (type, schedule_id) values ('report', $1)", [id]);

  const list = await api.call<{ items: unknown[] }>({ url: `/tasks?scheduleId=${id}` });
  expect(list.body.items).toMatchObject([{ type: 'report', scheduleId: id }]);

  expect(await remove(id)).toEqual({ status: 204, body: undefined });
  expect((await pool.query('select schedule_id from tasks')).rows).toEqual([{ schedule_id: null }]);
});

test('unknown schedules return 404', async () => {
  const id = randomUUID();
  const statuses = [await get(id), await change(id, { name: 'x' }), await remove(id)];
  expect(statuses.map(({ status }) => status)).toEqual([404, 404, 404]);
});
