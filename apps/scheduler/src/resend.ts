import type { Pool } from '@pulse/db';
import { CONSUMER_GROUP, streamKey, TASK_PRIORITIES, type TaskPriority } from '@pulse/shared';
import { sendToStreams, type QueuedTask } from './dispatch.js';
import type { Redis } from './redis.js';

const BATCH_SIZE = 500;

/**
 * Sends a new message for tasks that were queued at least `afterMs` ago but whose message is gone,
 * for example because Redis lost its data or the scheduler crashed before sending it. Returns how
 * many there were.
 *
 * A task may also have been queued for long simply because the workers are busy. Sending it again
 * would only make the backlog longer. Streams are read in order, so while any message is waiting, a
 * task's own message can only be gone if the task was queued before the oldest waiting one.
 */
export async function resendLostTasks(pool: Pool, redis: Redis, afterMs: number): Promise<number> {
  let total = 0;
  for (const priority of TASK_PRIORITIES) {
    const oldestWaiting = await oldestWaitingMessage(redis, priority);

    for (;;) {
      const { rows } = await pool.query<QueuedTask>(
        `with lost as (
           select id from tasks
           where status = 'QUEUED' and priority = $1
             -- "least" ignores nulls.
             and queued_at < least(now(), $2::timestamptz) - $3 * interval '1 millisecond'
           order by queued_at
           limit $4
           for update skip locked
         )
         update tasks set queued_at = now()
         from lost where tasks.id = lost.id
         returning tasks.id, tasks.priority`,
        [priority, oldestWaiting, afterMs, BATCH_SIZE],
      );
      await sendToStreams(redis, rows);

      total += rows.length;
      if (rows.length < BATCH_SIZE) break;
    }
  }
  return total;
}

/** When the oldest message not yet given to a worker was sent, or null if none is waiting. */
async function oldestWaitingMessage(redis: Redis, priority: TaskPriority): Promise<Date | null> {
  const key = streamKey(priority);
  if ((await redis.exists(key)) === 0) return null;

  const groups = await redis.xInfoGroups(key);
  const group = groups.find(({ name }) => name === CONSUMER_GROUP);
  const start = group ? `(${group['last-delivered-id']}` : '-';

  const message = (await redis.xRange(key, start, '+', { COUNT: 1 }))?.[0];
  // Message IDs start with the time they were added, in milliseconds.
  return message ? new Date(Number(message.id.split('-')[0])) : null;
}
