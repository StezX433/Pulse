import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { Pulse, type Run } from './pulse.js';

let pulse: Pulse;

beforeAll(async () => {
  pulse = await Pulse.start();
  await pulse.startWorker();
  await pulse.startWorker();
});

afterAll(() => pulse.stop());

function step(run: Run, key: string) {
  return run.tasks.find((task) => task.workflowStep === key)!;
}

function statuses(run: Run): Record<string, string> {
  return Object.fromEntries(run.tasks.map((task) => [task.workflowStep, task.status]));
}

test('runs the example workflow in order and passes results along', async () => {
  const file = join(import.meta.dirname, '../../examples/file-report.json');
  const workflow = JSON.parse(await readFile(file, 'utf8')) as object;
  const { id } = await pulse.runWorkflow(workflow, {
    file: 'sales.csv',
    email: 'team@example.com',
  });
  const run = await pulse.waitForRun(id, 'COMPLETED');

  const report = await pulse.getTask(step(run, 'report').id);
  expect(report.result).toEqual({ file: 'report.pdf', source: 'sales.csv', rows: 1200 });
  const notify = await pulse.getTask(step(run, 'notify').id);
  expect(notify.result).toEqual({ to: 'team@example.com', attachment: 'report.pdf' });

  // The two middle steps ran at the same time, and "report" waited for both.
  const sales = step(run, 'process-sales');
  const refunds = step(run, 'process-refunds');
  expect(sales.startedAt < refunds.finishedAt && refunds.startedAt < sales.finishedAt).toBe(true);
  expect(step(run, 'report').startedAt >= sales.finishedAt).toBe(true);
  expect(run.tasks.map((task) => task.attempt)).toEqual([1, 1, 1, 1, 1, 1]);
});

test('skips the steps after a failure, and can be continued', async () => {
  const { id } = await pulse.runWorkflow({
    name: 'Fails',
    steps: [
      { key: 'start', type: 'echo' },
      { key: 'broken', type: 'missing', maxAttempts: 1, dependsOn: ['start'] },
      { key: 'other', type: 'echo', dependsOn: ['start'] },
      { key: 'last', type: 'echo', dependsOn: ['broken', 'other'] },
    ],
  });
  const failed = await pulse.waitForRun(id, 'FAILED');
  expect(statuses(failed)).toEqual({
    start: 'COMPLETED',
    broken: 'DEAD_LETTER',
    other: 'COMPLETED',
    last: 'SKIPPED',
  });

  // Nothing was fixed, so the run fails again, but it did try the step a second time.
  await pulse.replayTask(step(failed, 'broken').id);
  const again = await pulse.waitForRun(id, 'FAILED');
  expect(statuses(again)).toEqual(statuses(failed));
  expect(step(again, 'broken').attempt).toBe(2);
  expect(step(again, 'other').attempt).toBe(1);
});
