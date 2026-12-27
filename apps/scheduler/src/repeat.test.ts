import { setTimeout as sleep } from 'node:timers/promises';
import { expect, test } from 'vitest';
import { repeat } from './repeat.js';

test('keeps running after an error', async () => {
  const controller = new AbortController();
  const errors: unknown[] = [];
  let runs = 0;

  await repeat(
    async () => {
      runs += 1;
      if (runs === 1) throw new Error('first run failed');
      if (runs === 3) controller.abort();
      await Promise.resolve();
    },
    { intervalMs: 1, signal: controller.signal, onError: (error) => errors.push(error) },
  );

  expect(runs).toBe(3);
  expect(errors).toHaveLength(1);
});

test('stops waiting at once, but lets the current run finish', async () => {
  const controller = new AbortController();
  let finished = false;

  const loop = repeat(
    async () => {
      await sleep(30);
      finished = true;
    },
    { intervalMs: 60_000, signal: controller.signal, onError: () => undefined },
  );
  await sleep(5);
  controller.abort();
  await loop;

  expect(finished).toBe(true);
});
