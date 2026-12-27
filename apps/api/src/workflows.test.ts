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
  await pool.query('truncate workflows, workflow_runs, tasks cascade');
});

interface Workflow {
  id: string;
  name: string;
  steps: unknown[];
}

interface Run {
  id: string;
  status: string;
  tasks: { id: string; workflowStep: string; status: string; dependsOn: string[] }[];
  [field: string]: unknown;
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
    ['steps.0.payload.x', [{ key: 'a', type: 'echo', payload: { x: { $from: 'b.y' } } }]],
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

describe('POST /workflows/:id/runs', () => {
  test('creates a task for each step, and starts those that wait for nothing', async () => {
    const workflow = await createReport();
    const { status, body } = await post<Run>(`/workflows/${workflow.id}/runs`, {
      input: { url: 'x' },
    });
    expect(status).toBe(201);
    expect(body).toMatchObject({
      workflowId: workflow.id,
      workflowName: 'File report',
      status: 'RUNNING',
      input: { url: 'x' },
      finishedAt: null,
      tasks: [
        { workflowStep: 'download', status: 'PENDING', dependsOn: [] },
        { workflowStep: 'validate', status: 'BLOCKED', dependsOn: ['download'] },
        { workflowStep: 'process', status: 'BLOCKED', priority: 'high', maxAttempts: 1 },
        { workflowStep: 'notify', status: 'BLOCKED', dependsOn: ['validate', 'process'] },
      ],
    });
    expect((await get(`/runs/${body.id}`)).body).toEqual(body);

    const task = await get(`/tasks/${body.tasks[0]!.id}`);
    expect(task.body).toMatchObject({ workflowRunId: body.id, payload: { rows: 3 } });
  });

  test('works without a body, and is not affected by later changes', async () => {
    const { id } = await createReport();
    const { body: run } = await post<Run>(`/workflows/${id}/runs`);
    expect(run.input).toEqual({});

    await api.call({ method: 'DELETE', url: `/workflows/${id}` });
    expect((await get(`/runs/${run.id}`)).body).toEqual({ ...run, workflowId: null });
  });

  test('rejects bad requests', async () => {
    const { id } = await createReport();
    const url = `/workflows/${id}/runs`;
    expect((await post(url, { input: [1] })).status).toBe(400);
    expect((await post(url, { input: { text: '\u0000' } })).status).toBe(400);
    expect((await post(`/workflows/${randomUUID()}/runs`)).status).toBe(404);
    expect((await get(`/runs/${randomUUID()}`)).status).toBe(404);
    expect((await pool.query('select 1 from workflow_runs')).rowCount).toBe(0);
  });
});

test('a run fills in its input, and is refused if a value is missing', async () => {
  const from = (reference: string) => ({ url: { $from: reference } });
  const { body: workflow } = await post<Workflow>('/workflows', {
    name: 'With input',
    steps: [
      { key: 'first', type: 'echo', payload: from('input.url') },
      { key: 'second', type: 'echo', payload: from('input.other'), dependsOn: ['first'] },
      { key: 'third', type: 'echo', payload: from('first.url'), dependsOn: ['second'] },
    ],
  });
  const url = `/workflows/${workflow.id}/runs`;

  const refused = await post<ErrorBody>(url, { input: { url: 'x' } });
  expect([refused.status, refused.body.error.code]).toEqual([400, 'invalid_input']);

  const { body: run } = await post<Run>(url, { input: { url: 'x', other: 'y' } });
  const payloads = await Promise.all(
    run.tasks.map(async ({ id }) => (await get<{ payload: unknown }>(`/tasks/${id}`)).body.payload),
  );
  expect(payloads).toEqual([{ url: 'x' }, from('input.other'), from('first.url')]);
});

describe('replaying a step', () => {
  const setStep = (step: string, status: string, attempt = 1) =>
    pool.query('update tasks set status = $2, attempt = $3 where workflow_step = $1', [
      step,
      status,
      attempt,
    ]);

  async function startReport(): Promise<{ run: Run; processId: string }> {
    const { id } = await createReport();
    const { body: run } = await post<Run>(`/workflows/${id}/runs`);
    return { run, processId: run.tasks.find((t) => t.workflowStep === 'process')!.id };
  }

  test('continues the run and gives skipped steps another chance', async () => {
    const { run, processId } = await startReport();
    await setStep('download', 'COMPLETED');
    await setStep('validate', 'COMPLETED');
    await setStep('process', 'DEAD_LETTER');
    await setStep('notify', 'SKIPPED', 0);
    await pool.query("update workflow_runs set status = 'FAILED', finished_at = now()");
    await pool.query('update tasks set advanced_at = now()');

    expect((await post(`/tasks/${processId}/replay`)).status).toBe(200);
    const { body } = await get<Run>(`/runs/${run.id}`);
    expect(body).toMatchObject({ status: 'RUNNING', finishedAt: null });
    expect(body.tasks.map((task) => task.status)).toEqual([
      'COMPLETED',
      'COMPLETED',
      'PENDING',
      'BLOCKED',
    ]);
    const { rows } = await pool.query<{ step: string }>(
      'select workflow_step as step from tasks where advanced_at is null order by 1',
    );
    expect(rows.map(({ step }) => step)).toEqual(['notify', 'process']);
  });

  test('is refused if it cannot help, and changes nothing', async () => {
    const { run, processId } = await startReport();
    await pool.query("update workflow_runs set status = 'FAILED'");

    await setStep('process', 'DEAD_LETTER', 0);
    const neverRan = await post<ErrorBody>(`/tasks/${processId}/replay`);
    expect([neverRan.status, neverRan.body.error.code]).toEqual([409, 'task_not_replayable']);
    expect((await get<Run>(`/runs/${run.id}`)).body.status).toBe('FAILED');

    await setStep('process', 'DEAD_LETTER', 1);
    await pool.query('update workflow_runs set cancel_requested_at = now()');
    const cancelled = await post<ErrorBody>(`/tasks/${processId}/replay`);
    expect([cancelled.status, cancelled.body.error.code]).toEqual([409, 'run_cancelled']);
  });
});

test('GET /runs lists runs with filters and pages', async () => {
  const report = await createReport();
  const other = await post<Workflow>('/workflows', {
    name: 'Other',
    steps: [{ key: 'a', type: 'echo' }],
  });
  const start = async (id: string) => (await post<Run>(`/workflows/${id}/runs`)).body.id;
  const first = await start(report.id);
  const second = await start(report.id);
  await start(other.body.id);
  await pool.query("update workflow_runs set status = 'FAILED' where id = $1", [first]);

  const list = async (query: string) =>
    (await get<{ items: Run[]; nextCursor: string | null }>(`/runs?${query}`)).body;
  const ids = ({ items }: { items: Run[] }) => items.map(({ id }) => id);
  expect(ids(await list(`workflowId=${report.id}`))).toEqual([second, first]);
  expect(ids(await list('status=FAILED'))).toEqual([first]);

  const page = await list('limit=2');
  expect(ids(await list(`limit=2&cursor=${page.nextCursor}`))).toEqual([first]);
  expect((await get('/runs?status=NOPE')).status).toBe(400);
});

describe('POST /runs/:id/cancel', () => {
  test('cancels waiting steps and asks running ones to stop', async () => {
    const { id } = await createReport();
    const { body: run } = await post<Run>(`/workflows/${id}/runs`);
    await pool.query("update tasks set status = 'COMPLETED' where workflow_step = 'download'");
    await pool.query("update tasks set status = 'RUNNING' where workflow_step = 'validate'");

    const { status, body } = await post<Run>(`/runs/${run.id}/cancel`);
    expect(status).toBe(202);
    expect(body.cancelRequestedAt).not.toBeNull();
    expect(body.tasks).toMatchObject([
      { status: 'COMPLETED', cancelRequestedAt: null },
      { status: 'RUNNING', cancelRequestedAt: expect.any(String) as string },
      { status: 'CANCELLED' },
      { status: 'CANCELLED' },
    ]);
  });

  test('can be repeated, but not used on finished runs', async () => {
    const { id } = await createReport();
    const { body: run } = await post<Run>(`/workflows/${id}/runs`);
    const cancel = () => post<ErrorBody>(`/runs/${run.id}/cancel`);
    expect([(await cancel()).status, (await cancel()).status]).toEqual([202, 202]);

    await pool.query("update workflow_runs set status = 'CANCELLED'");
    expect((await cancel()).status).toBe(200);
    await pool.query("update workflow_runs set status = 'COMPLETED'");
    const refused = await cancel();
    expect([refused.status, refused.body.error.code]).toEqual([409, 'run_not_cancellable']);
    expect((await post(`/runs/${randomUUID()}/cancel`)).status).toBe(404);
  });
});
