import { afterAll, beforeAll, expect, test } from 'vitest';
import { startTestApi, type TestApi } from '../testing.js';

let api: TestApi;
beforeAll(async () => {
  api = await startTestApi();
});
afterAll(() => api.stop());

test('GET /workers tells working, crashed and stopped workers apart', async () => {
  await api.pool.query(
    `insert into workers (id, concurrency, running_tasks, lease, last_seen_at, stopped_at) values
       ('busy', 10, 4, '30 seconds', now() - interval '6 seconds', null),
       ('patient', 5, 1, '10 minutes', now() - interval '5 minutes', null),
       ('crashed', 10, 7, '30 seconds', now() - interval '31 seconds', null),
       ('stopped', 10, 0, '30 seconds', now(), now()),
       ('old', 10, 0, '30 seconds', now() - interval '2 days', null)`,
  );
  const { body } = await api.call<{
    items: { id: string; status: string; runningTasks: number }[];
  }>({ url: '/workers' });
  expect(body.items.map(({ id, status, runningTasks }) => [id, status, runningTasks])).toEqual([
    ['busy', 'online', 4],
    ['patient', 'online', 1],
    ['stopped', 'stopped', 0],
    ['crashed', 'offline', 0],
  ]);
});
