import { createPool, type Pool } from '@pulse/db';
import { createTestDatabase, type TestDatabase } from '@pulse/db/testing';
import type { TaskStatus } from '@pulse/shared';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { advanceWorkflows } from './advance.js';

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
  await pool.query('truncate workflow_runs, tasks cascade');
});

/** Starts a run whose steps are written as { key: 'dependency dependency' }. */
async function addRun(graph: Record<string, string>): Promise<string> {
  const { rows } = await pool.query<{ id: string }>(
    "insert into workflow_runs (workflow_name) values ('test') returning id",
  );
  const runId = rows[0]!.id;
  for (const [step, dependsOn] of Object.entries(graph)) {
    await pool.query(
      `insert into tasks (type, status, workflow_run_id, workflow_step)
       values ('echo', $1, $2, $3)`,
      [dependsOn === '' ? 'PENDING' : 'BLOCKED', runId, step],
    );
  }
  for (const [step, dependsOn] of Object.entries(graph)) {
    await pool.query(
      `insert into task_dependencies (task_id, depends_on_id)
       select task.id, dependency.id from tasks as task, tasks as dependency
       where task.workflow_run_id = $1 and task.workflow_step = $2
         and dependency.workflow_run_id = $1 and dependency.workflow_step = any($3)`,
      [runId, step, dependsOn.split(' ')],
    );
  }
  return runId;
}

async function finish(runId: string, step: string, status: TaskStatus = 'COMPLETED') {
  await pool.query(
    `update tasks set status = $3, finished_at = now()
     where workflow_run_id = $1 and workflow_step = $2`,
    [runId, step, status],
  );
}

/** The status of the run and each step, for example "RUNNING a:COMPLETED b:PENDING". */
async function state(runId: string): Promise<string> {
  const { rows } = await pool.query<{ state: string }>(
    `select workflow_runs.status || ' ' ||
       string_agg(workflow_step || ':' || tasks.status, ' ' order by workflow_step) as state
     from workflow_runs join tasks on workflow_run_id = workflow_runs.id
     where workflow_runs.id = $1 group by workflow_runs.id`,
    [runId],
  );
  return rows[0]!.state;
}

const DIAMOND = { a: '', b: 'a', c: 'a', d: 'b c' };

test('starts each step once everything before it has completed', async () => {
  const run = await addRun(DIAMOND);
  await advanceWorkflows(pool);
  expect(await state(run)).toBe('RUNNING a:PENDING b:BLOCKED c:BLOCKED d:BLOCKED');

  await finish(run, 'a');
  await advanceWorkflows(pool);
  expect(await state(run)).toBe('RUNNING a:COMPLETED b:PENDING c:PENDING d:BLOCKED');

  await finish(run, 'b');
  await advanceWorkflows(pool);
  expect(await state(run)).toBe('RUNNING a:COMPLETED b:COMPLETED c:PENDING d:BLOCKED');

  await finish(run, 'c');
  await advanceWorkflows(pool);
  expect(await state(run)).toBe('RUNNING a:COMPLETED b:COMPLETED c:COMPLETED d:PENDING');

  await finish(run, 'd');
  await advanceWorkflows(pool);
  expect(await state(run)).toBe('COMPLETED a:COMPLETED b:COMPLETED c:COMPLETED d:COMPLETED');
});

test('looks at each finished task once, and only at tasks in workflows', async () => {
  const run = await addRun({ a: '', b: 'a' });
  await pool.query("insert into tasks (type, status) values ('echo', 'COMPLETED')");
  await finish(run, 'a');
  expect(await advanceWorkflows(pool)).toBe(1);
  expect(await advanceWorkflows(pool)).toBe(0);
});

test('several schedulers finish many runs correctly', async () => {
  const runs: string[] = [];
  for (let i = 0; i < 15; i += 1) runs.push(await addRun(DIAMOND));

  // Stands in for workers. Parallel branches finish while the schedulers are busy.
  for (let round = 0; round < 40; round += 1) {
    await Promise.all([
      pool.query(
        `update tasks set status = 'COMPLETED', finished_at = now()
         where id in (
           select id from tasks where status = 'PENDING' order by random() limit 10
           for update skip locked
         )`,
      ),
      advanceWorkflows(pool),
      advanceWorkflows(pool),
    ]);
  }
  await advanceWorkflows(pool);
  for (const run of runs) expect(await state(run)).toMatch(/^COMPLETED /);
});

async function setPayload(runId: string, step: string, payload: unknown): Promise<void> {
  await pool.query(
    'update tasks set payload = $3 where workflow_run_id = $1 and workflow_step = $2',
    [runId, step, JSON.stringify(payload)],
  );
}

test('passes the input and earlier results to a step', async () => {
  // The same step keys in two runs must not get mixed up.
  const runs = [await addRun({ a: '', b: 'a', c: 'b' }), await addRun({ a: '', b: 'a', c: 'b' })];
  for (const [index, run] of runs.entries()) {
    await pool.query('update workflow_runs set input = $2 where id = $1', [run, { n: index }]);
    await setPayload(run, 'c', {
      input: { $from: 'input.n' },
      first: { $from: 'a.value' },
      all: { $from: 'b' },
      fixed: 1,
    });
    await finish(run, 'a');
    await finish(run, 'b');
    await pool.query(
      `update tasks set result = jsonb_build_object('value', workflow_step || $2::text)
       where workflow_run_id = $1 and workflow_step in ('a', 'b')`,
      [run, index],
    );
  }
  await advanceWorkflows(pool);

  const { rows } = await pool.query(
    "select payload from tasks where workflow_step = 'c' order by payload -> 'input'",
  );
  expect(rows).toEqual([
    { payload: { input: 0, first: 'a0', all: { value: 'b0' }, fixed: 1 } },
    { payload: { input: 1, first: 'a1', all: { value: 'b1' }, fixed: 1 } },
  ]);
});

test('fails a step that needs a value which does not exist', async () => {
  const run = await addRun({ a: '', b: 'a' });
  await setPayload(run, 'b', { x: { $from: 'a.missing' } });
  await finish(run, 'a');
  await advanceWorkflows(pool);

  expect(await state(run)).toBe('FAILED a:COMPLETED b:DEAD_LETTER');
  const { rows } = await pool.query("select error from tasks where workflow_step = 'b'");
  expect(rows).toEqual([{ error: 'Could not fill in the payload: "a.missing" does not exist' }]);
});

test.each<TaskStatus>(['DEAD_LETTER', 'CANCELLED'])(
  'skips everything after a %s step, but finishes the rest',
  async (failure) => {
    const run = await addRun({ a: '', b: 'a', c: 'b', d: 'c x', x: '', y: 'x' });
    await finish(run, 'a', failure);
    await advanceWorkflows(pool);
    expect(await state(run)).toBe(
      `RUNNING a:${failure} b:SKIPPED c:SKIPPED d:SKIPPED x:PENDING y:BLOCKED`,
    );

    await finish(run, 'x');
    await advanceWorkflows(pool);
    await finish(run, 'y');
    await advanceWorkflows(pool);
    expect(await state(run)).toBe(
      `FAILED a:${failure} b:SKIPPED c:SKIPPED d:SKIPPED x:COMPLETED y:COMPLETED`,
    );
  },
);

test('a run that was asked to stop ends as CANCELLED, unless everything completed', async () => {
  const stopped = await addRun({ a: '', b: '' });
  const completed = await addRun({ a: '' });
  await pool.query('update workflow_runs set cancel_requested_at = now()');
  await finish(stopped, 'a');
  await finish(stopped, 'b', 'CANCELLED');
  await finish(completed, 'a');
  await advanceWorkflows(pool);
  expect(await state(stopped)).toMatch(/^CANCELLED/);
  expect(await state(completed)).toMatch(/^COMPLETED/);
});
