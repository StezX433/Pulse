import type { TaskPriority } from './task.js';

// The Go worker has its own copy of these names, in worker/internal/queue. Keep them in sync.

export const CONSUMER_GROUP = 'workers';

/**
 * Services publish an empty message here after changing something that dashboards show. It is only a
 * hint to load the new state, so nothing breaks if one is lost.
 */
export const CHANGES_CHANNEL = 'pulse:changes';

/** Each entry has one field, `task_id`. */
export function streamKey(priority: TaskPriority): string {
  return `pulse:tasks:${priority}`;
}
