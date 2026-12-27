/** Task priorities, highest first. Each one has its own Redis stream. */
export const TASK_PRIORITIES = ['high', 'default', 'low'] as const;

export type TaskPriority = (typeof TASK_PRIORITIES)[number];
