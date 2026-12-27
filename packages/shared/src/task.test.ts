import { expect, test } from 'vitest';
import {
  canTransition,
  isTerminal,
  statusesBefore,
  TASK_STATUSES,
  type TaskStatus,
} from './task.js';

test.each<TaskStatus[]>([
  ['PENDING', 'QUEUED', 'RUNNING', 'COMPLETED'],
  ['PENDING', 'QUEUED', 'RUNNING', 'RETRYING', 'QUEUED', 'RUNNING', 'DEAD_LETTER'],
  ['BLOCKED', 'PENDING', 'CANCELLED'],
  ['BLOCKED', 'SKIPPED'],
])('allows the path %s → %s → …', (...path) => {
  for (const [i, to] of path.slice(1).entries()) {
    expect(canTransition(path[i]!, to), `${path[i]} → ${to}`).toBe(true);
  }
});

test.each<[TaskStatus, TaskStatus]>([
  ['PENDING', 'RUNNING'],
  ['QUEUED', 'COMPLETED'],
  ['RUNNING', 'QUEUED'],
  ['COMPLETED', 'RUNNING'],
  ['CANCELLED', 'PENDING'],
])('rejects %s → %s', (from, to) => {
  expect(canTransition(from, to)).toBe(false);
});

test('finished statuses are terminal', () => {
  expect(TASK_STATUSES.filter(isTerminal)).toEqual([
    'COMPLETED',
    'DEAD_LETTER',
    'CANCELLED',
    'SKIPPED',
  ]);
});

test('every unfinished status can be cancelled', () => {
  expect(statusesBefore('CANCELLED')).toEqual(
    TASK_STATUSES.filter((status) => !isTerminal(status)),
  );
});
