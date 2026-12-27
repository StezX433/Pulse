/** Task priorities, highest first. Each one has its own Redis stream. */
export const TASK_PRIORITIES = ['high', 'default', 'low'] as const;

export type TaskPriority = (typeof TASK_PRIORITIES)[number];

export const TASK_STATUSES = [
  'BLOCKED',
  'PENDING',
  'QUEUED',
  'RUNNING',
  'RETRYING',
  'COMPLETED',
  'DEAD_LETTER',
  'CANCELLED',
  'SKIPPED',
] as const;

export type TaskStatus = (typeof TASK_STATUSES)[number];

/** Allowed status changes. Keep in sync with the diagram in the README. */
const TRANSITIONS: Record<TaskStatus, readonly TaskStatus[]> = {
  BLOCKED: ['PENDING', 'SKIPPED', 'DEAD_LETTER', 'CANCELLED'],
  PENDING: ['QUEUED', 'CANCELLED'],
  QUEUED: ['RUNNING', 'CANCELLED'],
  RUNNING: ['COMPLETED', 'RETRYING', 'DEAD_LETTER', 'CANCELLED'],
  RETRYING: ['QUEUED', 'CANCELLED'],
  COMPLETED: [],
  DEAD_LETTER: ['PENDING'],
  CANCELLED: [],
  SKIPPED: ['BLOCKED'],
};

export function canTransition(from: TaskStatus, to: TaskStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

/** Statuses that may change to `to`, for use in the `where` clause of an update. */
export function statusesBefore(to: TaskStatus): TaskStatus[] {
  return TASK_STATUSES.filter((from) => canTransition(from, to));
}

const FINISHED: readonly TaskStatus[] = ['COMPLETED', 'DEAD_LETTER', 'CANCELLED', 'SKIPPED'];

/** True if the task will not run again, unless someone replays it. */
export function isFinished(status: TaskStatus): boolean {
  return FINISHED.includes(status);
}
