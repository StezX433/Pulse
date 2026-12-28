import { expect, test } from 'vitest';
import { formatCount, formatDuration, formatRelative } from './format.js';

test.each([
  [0, '0'],
  [9_999, '9,999'],
  [12_345, '12.3K'],
  [4_000_000, '4M'],
])('formatCount(%d)', (count, text) => expect(formatCount(count)).toBe(text));

test.each([
  [0, '0 ms'],
  [999.4, '999 ms'],
  [999.6, '1 s'],
  [1_540, '1.5 s'],
  [59_960, '1m'],
  [125_000, '2m 5s'],
  [3_600_000, '1h'],
  [3_605_000, '1h'],
  [90_061_000, '1d 1h'],
])('formatDuration(%d)', (ms, text) => expect(formatDuration(ms)).toBe(text));

test.each([
  [0, 'now'],
  [-59_900, '59s ago'],
  [-60_000, '1m ago'],
  [125_000, 'in 2m 5s'],
])('formatRelative at %d ms', (offset, text) => {
  const now = Date.parse('2026-01-01T00:00:00Z');
  expect(formatRelative(new Date(now + offset).toISOString(), now)).toBe(text);
});
