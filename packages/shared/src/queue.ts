import type { TaskPriority } from './task.js';

// The Go worker has its own copy of these names, in worker/internal/queue. Keep them in sync.

export const CONSUMER_GROUP = 'workers';

/** Each entry has one field, `task_id`. */
export function streamKey(priority: TaskPriority): string {
  return `pulse:tasks:${priority}`;
}
