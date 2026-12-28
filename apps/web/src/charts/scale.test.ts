import { expect, test } from 'vitest';
import { countTicks, durationTicks, timeTicks } from './scale.js';

test.each([
  [0, [0, 1]],
  [1, [0, 1]],
  [3, [0, 1, 2, 3]],
  [7, [0, 2, 4, 6, 8]],
  [41, [0, 20, 40, 60]],
  [1000, [0, 500, 1000]],
])('countTicks(%d)', (max, expected) => expect(countTicks(max)).toEqual(expected));

test.each([
  [0, [0, 1]],
  [350, [0, 100, 200, 300, 400]],
  [50_000, [0, 15_000, 30_000, 45_000, 60_000]],
  [100 * 3_600_000, [0, 48, 96, 144].map((hours) => hours * 3_600_000)],
])('durationTicks(%d)', (max, expected) => expect(durationTicks(max)).toEqual(expected));

test('timeTicks uses round local times that fit', () => {
  const from = new Date(2026, 0, 1, 9, 7).getTime();
  const to = new Date(2026, 0, 1, 10, 7).getTime();
  const labels = (count: number) =>
    timeTicks(from, to, count).map((time) => `${time.getHours()}:${time.getMinutes()}`);
  expect(labels(6)).toEqual(['9:10', '9:20', '9:30', '9:40', '9:50', '10:0']);
  expect(labels(2)).toEqual(['9:30', '10:0']);
});
