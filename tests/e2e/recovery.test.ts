import { afterAll, beforeAll, expect, test } from 'vitest';
import { Pulse } from './pulse.js';

let pulse: Pulse;

beforeAll(async () => {
  pulse = await Pulse.start();
  await pulse.startWorker();
  await pulse.startWorker();
});

afterAll(() => pulse.stop());

test('another worker finishes the task when a worker is killed', async () => {
  const { id } = await pulse.createTask({ type: 'sleep', payload: { seconds: 2 } });
  const running = await pulse.waitForStatus(id, 'RUNNING');
  const killed = running.workerId!;
  pulse.killWorker(killed);

  const task = await pulse.waitForStatus(id, 'COMPLETED');
  expect(task).toMatchObject({ attempt: 2, result: { slept: 2 } });
  expect(task.workerId).not.toBe(killed);
  expect(task.events).toMatchObject([
    { to: 'PENDING' },
    { to: 'QUEUED' },
    { to: 'RUNNING' },
    { to: 'RETRYING', error: `Worker ${killed} stopped responding` },
    { to: 'QUEUED' },
    { to: 'RUNNING' },
    { to: 'COMPLETED' },
  ]);
});

test('a running task can be cancelled', async () => {
  const { id } = await pulse.createTask({ type: 'sleep', payload: { seconds: 3600 } });
  await pulse.waitForStatus(id, 'RUNNING');
  await pulse.cancelTask(id);

  const task = await pulse.waitForStatus(id, 'CANCELLED');
  expect(task.attempt).toBe(1);
});
