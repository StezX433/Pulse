import { expect, test } from 'vitest';
import {
  canTransition,
  isFinished,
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

test('only a replay changes a finished status', () => {
  for (const from of TASK_STATUSES.filter(isFinished)) {
    const next = TASK_STATUSES.filter((to) => canTransition(from, to));
    const afterReplay = { DEAD_LETTER: ['PENDING'], SKIPPED: ['BLOCKED'] };
    expect(next, from).toEqual(afterReplay[from as keyof typeof afterReplay] ?? []);
  }
});

test('every unfinished status can be cancelled', () => {
  expect(statusesBefore('CANCELLED')).toEqual(
    TASK_STATUSES.filter((status) => !isFinished(status)),
  );
});
