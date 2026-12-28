import type { Pool } from '@pulse/db';
import type { TaskStatus } from '@pulse/shared';
import type { FastifyInstance } from 'fastify';
import { TASK_COLUMNS, taskIdSchema, taskNotFound, toTask, type TaskRow } from './model.js';

interface TaskEventRow {
  from_status: TaskStatus | null;
  to_status: TaskStatus;
  attempt: number;
  error: string | null;
  created_at: Date;
}

export function toTaskEvent(row: TaskEventRow) {
  return {
    from: row.from_status,
    to: row.to_status,
    attempt: row.attempt,
    error: row.error,
    at: row.created_at,
  };
}

export function getTaskRoute(app: FastifyInstance, pool: Pool) {
  app.get('/tasks/:id', async (request) => {
    const { id } = taskIdSchema.parse(request.params);
    const [tasks, events] = await Promise.all([
      pool.query<TaskRow>(`select ${TASK_COLUMNS} from tasks where id = $1`, [id]),
      pool.query<TaskEventRow>(
        `select from_status, to_status, attempt, error, created_at
         from task_events where task_id = $1 order by id`,
        [id],
      ),
    ]);

    const task = tasks.rows[0];
    if (!task) throw taskNotFound();
    return { ...toTask(task), events: events.rows.map(toTaskEvent) };
  });
}
