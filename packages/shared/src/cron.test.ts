import { expect, test } from 'vitest';
import { findCronProblem, isTimezone, nextRun } from './cron.js';

function runs(cron: string, timezone: string, after: string, count: number): string[] {
  const result: string[] = [];
  let time = new Date(after);
  for (let i = 0; i < count; i += 1) {
    time = nextRun(cron, timezone, time)!;
    result.push(time.toISOString().slice(0, 16));
  }
  return result;
}

test('follows the time zone', () => {
  expect(runs('0 9 * * *', 'Asia/Kolkata', '2026-01-01T00:00Z', 2)).toEqual([
    '2026-01-01T03:30',
    '2026-01-02T03:30',
  ]);
});

test('is always later than the given time', () => {
  expect(runs('0 9 * * *', 'UTC', '2026-01-01T09:00Z', 1)).toEqual(['2026-01-02T09:00']);
  expect(runs('0 9 * * *', 'UTC', '2026-01-01T08:59:59.999Z', 1)).toEqual(['2026-01-01T09:00']);
});

test('still runs on the day clocks go forward and skip that hour', () => {
  expect(runs('30 2 * * *', 'America/New_York', '2026-03-07T12:00Z', 2)).toEqual([
    '2026-03-08T07:00',
    '2026-03-09T06:30',
  ]);
});

test('runs once on the day clocks go back and repeat that hour', () => {
  expect(runs('30 1 * * *', 'America/New_York', '2026-10-31T12:00Z', 2)).toEqual([
    '2026-11-01T05:30',
    '2026-11-02T06:30',
  ]);
});

test('keeps an even pace through a clock change', () => {
  expect(runs('0 * * * *', 'America/New_York', '2026-11-01T04:30Z', 4)).toEqual([
    '2026-11-01T05:00',
    '2026-11-01T06:00',
    '2026-11-01T07:00',
    '2026-11-01T08:00',
  ]);
});

test.each(['0 9 * * *', '*/5 9-17 * * MON-FRI', '0 0 L * *', '0 0 29 2 *', '@daily'])(
  'accepts %j',
  (cron) => {
    expect(findCronProblem(cron)).toBeUndefined();
  },
);

test.each([
  ['', 'Use five fields'],
  ['every day', 'Use five fields'],
  ['* * * * * *', 'Use five fields'],
  ['2030-01-01T00:00:00', 'Use five fields'],
  ['@reboot', 'Use five fields'],
  ['60 * * * *', 'Invalid value for minute: 60'],
  ['0 0 30 2 *', 'never matches a date'],
])('rejects %j', (cron, problem) => {
  expect(findCronProblem(cron)).toContain(problem);
});

test('recognises time zones', () => {
  expect(['UTC', 'Asia/Kolkata', 'America/New_York'].every(isTimezone)).toBe(true);
  expect(['', 'Mars/Base', 'nowhere'].some(isTimezone)).toBe(false);
});
