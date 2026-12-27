import type { Pool } from '@pulse/db';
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
  await pool.query('truncate workflows, workflow_runs, tasks cascade');
});

interface Workflow {
  id: string;
  name: string;
  steps: unknown[];
}

const post = <T>(url: string, payload?: object) =>
  api.call<T>({ method: 'POST', url, ...(payload && { payload }) });
const get = <T>(url: string) => api.call<T>({ method: 'GET', url });

const report = {
  name: 'File report',
  steps: [
    { key: 'download', type: 'echo', payload: { rows: 3 } },
    { key: 'validate', type: 'echo', dependsOn: ['download'] },
    { key: 'process', type: 'echo', dependsOn: ['download'], priority: 'high', maxAttempts: 1 },
    { key: 'notify', type: 'echo', dependsOn: ['validate', 'process'] },
  ],
};

const createReport = async () => (await post<Workflow>('/workflows', report)).body;

describe('workflow definitions', () => {
  test('are stored with defaults filled in', async () => {
    const { status, body } = await post<Workflow>('/workflows', report);
    expect(status).toBe(201);
    expect(body).toMatchObject(report);
    expect(body.steps[0]).toEqual({
      key: 'download',
      type: 'echo',
      payload: { rows: 3 },
      priority: 'default',
      maxAttempts: 3,
      timeoutSeconds: 300,
      dependsOn: [],
    });
    expect((await get(`/workflows/${body.id}`)).body).toEqual(body);
    expect((await get('/workflows')).body).toEqual({ items: [body] });
  });

  test.each([
    ['steps', []],
    ['steps.0.key', [{ key: 'Not valid', type: 'echo' }]],
    ['steps.0.type', [{ key: 'a' }]],
    [
      'steps.1.dependsOn.0',
      [
        { key: 'a', type: 'echo' },
        { key: 'b', type: 'echo', dependsOn: ['x'] },
      ],
    ],
    ['steps.0.dependsOn', [{ key: 'a', type: 'echo', dependsOn: ['a'] }]],
  ])('are rejected with the place of the problem: %s', async (path, steps) => {
    const { status, body } = await post<ErrorBody>('/workflows', { name: 'Bad', steps });
    expect(status).toBe(400);
    expect(body.error.issues?.map((issue) => issue.path)).toEqual([path]);
  });

  test('need a unique name', async () => {
    await createReport();
    const { status, body } = await post<ErrorBody>('/workflows', report);
    expect([status, body.error.code]).toEqual([409, 'workflow_name_taken']);
  });

  test('can be replaced and deleted', async () => {
    const { id } = await createReport();
    const url = `/workflows/${id}`;
    const payload = { name: 'Short', steps: [{ key: 'only', type: 'echo' }] };

    const replaced = await api.call<Workflow>({ method: 'PUT', url, payload });
    expect(replaced.body).toMatchObject({ id, name: 'Short', steps: [{ key: 'only' }] });

    expect((await api.call({ method: 'DELETE', url })).status).toBe(204);
    expect((await get(url)).status).toBe(404);
    expect((await api.call({ method: 'PUT', url, payload })).status).toBe(404);
    expect((await api.call({ method: 'DELETE', url })).status).toBe(404);
  });
});
