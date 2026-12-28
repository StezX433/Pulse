import { afterAll, beforeAll, expect, test } from 'vitest';
import { startTestApi, type TestApi } from './testing.js';

let api: TestApi;
beforeAll(async () => {
  api = await startTestApi();
});
afterAll(() => api.stop());

test('groups requests by route, not by path', async () => {
  const missing = '7d9f2c1e-0000-4000-8000-000000000001';
  await api.call({ url: `/tasks/${missing}` });
  await api.call({ url: '/tasks' });
  await api.app.inject({ url: '/tasks' });
  await api.call({ url: '/no/such/route' });

  const text = await api.metrics.metrics();
  const count = 'pulse_http_request_duration_seconds_count';
  expect(text).toContain(`${count}{method="GET",route="/tasks/:id",status="404"} 1`);
  expect(text).toContain(`${count}{method="GET",route="/tasks",status="200"} 1`);
  expect(text).toContain(`${count}{method="GET",route="/tasks",status="401"} 1`);
  expect(text).toContain(`${count}{method="GET",route="unknown",status="404"} 1`);
  expect(text).not.toContain(missing);
  expect(text).toContain('pulse_live_connections 0');
});

test('does not serve metrics to API clients', async () => {
  expect((await api.call({ url: '/metrics' })).status).toBe(404);
});
