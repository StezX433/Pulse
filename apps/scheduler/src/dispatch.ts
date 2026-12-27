import type { Pool } from '@pulse/db';
import { streamKey, type TaskPriority } from '@pulse/shared';
import type { Redis } from './redis.js';

const BATCH_SIZE = 500;

export interface QueuedTask {
  id: string;
  priority: TaskPriority;
}

/**
 * Queues every task that is due and returns how many there were.
 *
 * The status is saved before the message is sent. A crash in between loses the message, but never
 * sends one for a task that is not queued yet.
 */
export async function dispatchDueTasks(pool: Pool, redis: Redis): Promise<number> {
  // Do not mark tasks as queued while there is no queue to send them to.
  await redis.ping();

  let total = 0;
  for (;;) {
    const { rows } = await pool.query<QueuedTask>(
      `with due as (
         select id from tasks
         where status in ('PENDING', 'RETRYING') and run_at <= now()
         order by run_at
         limit $1
         for update skip locked
       )
       update tasks set status = 'QUEUED', queued_at = now()
       from due where tasks.id = due.id
       returning tasks.id, tasks.priority`,
      [BATCH_SIZE],
    );
    await sendToStreams(redis, rows);

    total += rows.length;
    if (rows.length < BATCH_SIZE) return total;
  }
}

export async function sendToStreams(redis: Redis, tasks: QueuedTask[]): Promise<void> {
  if (tasks.length === 0) return;
  const batch = redis.multi();
  for (const { id, priority } of tasks) batch.xAdd(streamKey(priority), '*', { task_id: id });
  await batch.execAsPipeline();
}
