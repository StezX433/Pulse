import type { Pool } from '@pulse/db';
import { statusesBefore } from '@pulse/shared';
import type { FastifyInstance } from 'fastify';
import { HttpError } from '../errors.js';
import { TASK_COLUMNS, taskIdSchema, taskNotFound, toTask, type TaskRow } from './model.js';

/** SQL that cancels a task, or asks its worker to stop it if it is running. */
export const CANCEL_TASK = `
  status = case when status = 'RUNNING' then status else 'CANCELLED' end,
  finished_at = case when status = 'RUNNING' then null else now() end,
  cancel_requested_at = coalesce(cancel_requested_at, now())`;

/**
 * Cancels a task. If it is already running, its worker is asked to stop it. That takes a few seconds,
 * so the response is 202 and still shows the task as running. A task that finishes first is saved as
 * completed.
 */
export function cancelTaskRoute(app: FastifyInstance, pool: Pool) {
  app.post('/tasks/:id/cancel', async (request, reply) => {
    const { id } = taskIdSchema.parse(request.params);

    // Checking the status in the update means a worker cannot start the task in between.
    const updated = await pool.query<TaskRow>(
      `update tasks set ${CANCEL_TASK}
       where id = $1 and status = any($2)
       returning ${TASK_COLUMNS}`,
      [id, statusesBefore('CANCELLED')],
    );
    if (updated.rows[0]) {
      const task = toTask(updated.rows[0]);
      return reply.code(task.status === 'RUNNING' ? 202 : 200).send(task);
    }

    const current = await pool.query<TaskRow>(`select ${TASK_COLUMNS} from tasks where id = $1`, [
      id,
    ]);
    const task = current.rows[0];
    if (!task) throw taskNotFound();
    if (task.status === 'CANCELLED') return toTask(task);
    throw new HttpError(
      409,
      'task_not_cancellable',
      `A task with status ${task.status} cannot be cancelled`,
    );
  });
}
