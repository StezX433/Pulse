import { afterAll, beforeAll, expect, test } from 'vitest';
import { Pulse } from './pulse.js';

let pulse: Pulse;
beforeAll(async () => {
  pulse = await Pulse.start();
  await pulse.startWorker();
});
afterAll(() => pulse.stop());

test('tells dashboards when a worker changes a task', async () => {
  const { id } = await pulse.createTask({ type: 'sleep', payload: { seconds: 2 } });
  await pulse.waitForStatus(id, 'RUNNING');

  // Only looks at the task when told to, so the test fails if the last change is not announced.
  const seen: string[] = [];
  const socket = await new Promise<WebSocket>((resolve, reject) => {
    const listening = pulse.listen(() => {
      pulse
        .getTask(id)
        .then(({ status }) => {
          seen.push(status);
          if (status === 'COMPLETED') resolve(listening);
        })
        .catch(reject);
    });
    listening.catch(reject);
  });
  socket.close();
  expect(seen.at(-1)).toBe('COMPLETED');
});
