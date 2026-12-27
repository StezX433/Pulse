import type { Pool } from '@pulse/db';
import type { FastifyInstance } from 'fastify';
import { HttpError } from '../errors.js';
import { TASK_COLUMNS, taskIdSchema, taskNotFound, toTask, type TaskRow } from './model.js';

/** Runs a dead-letter task again, with a full set of attempts. */
export function replayTaskRoute(app: FastifyInstance, pool: Pool) {
  app.post('/tasks/:id/replay', async (request) => {
    const { id } = taskIdSchema.parse(request.params);

    const replayed = await pool.query<TaskRow>(
      `update tasks set
         status = 'PENDING', run_at = now(), uncounted_attempts = attempt,
         error = null, finished_at = null
       where id = $1 and status = 'DEAD_LETTER'
       returning ${TASK_COLUMNS}`,
      [id],
    );
    if (replayed.rows[0]) return toTask(replayed.rows[0]);

    const current = await pool.query<{ status: string }>('select status from tasks where id = $1', [
      id,
    ]);
    if (!current.rows[0]) throw taskNotFound();
    throw new HttpError(
      409,
      'task_not_replayable',
      `Only DEAD_LETTER tasks can be replayed. This one is ${current.rows[0].status}`,
    );
  });
}
