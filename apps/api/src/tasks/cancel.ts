import type { Pool } from '@pulse/db';
import { statusesBefore } from '@pulse/shared';
import type { FastifyInstance } from 'fastify';
import { HttpError } from '../errors.js';
import { TASK_COLUMNS, taskIdSchema, taskNotFound, toTask, type TaskRow } from './model.js';

// Stopping a running task needs its worker to cooperate, which is not supported yet.
const CANCELLABLE = statusesBefore('CANCELLED').filter((status) => status !== 'RUNNING');

export function cancelTaskRoute(app: FastifyInstance, pool: Pool) {
  app.post('/tasks/:id/cancel', async (request) => {
    const { id } = taskIdSchema.parse(request.params);

    // Checking the status in the update means a worker cannot start the task in between.
    const cancelled = await pool.query<TaskRow>(
      `update tasks set status = 'CANCELLED', finished_at = now()
       where id = $1 and status = any($2)
       returning ${TASK_COLUMNS}`,
      [id, CANCELLABLE],
    );
    if (cancelled.rows[0]) return toTask(cancelled.rows[0]);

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
