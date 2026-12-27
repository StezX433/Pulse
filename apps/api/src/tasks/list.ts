import type { Pool } from '@pulse/db';
import { TASK_PRIORITIES, TASK_STATUSES } from '@pulse/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { HttpError } from '../errors.js';
import { SUMMARY_COLUMNS, taskTypeSchema, toTaskSummary, type TaskSummaryRow } from './model.js';

const querySchema = z.strictObject({
  status: z.enum(TASK_STATUSES).optional(),
  type: taskTypeSchema.optional(),
  priority: z.enum(TASK_PRIORITIES).optional(),
  scheduleId: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.uuid().optional(),
});

/** Newest first. The cursor is the ID of the last task on the previous page. */
export function listTasksRoute(app: FastifyInstance, pool: Pool) {
  app.get('/tasks', async (request) => {
    const { limit, cursor, scheduleId, ...rest } = querySchema.parse(request.query);
    const filters = { ...rest, ...(scheduleId && { schedule_id: scheduleId }) };

    const conditions: string[] = [];
    const values: unknown[] = [];
    for (const [column, value] of Object.entries(filters)) {
      values.push(value);
      conditions.push(`${column} = $${values.length}`);
    }

    if (cursor !== undefined) {
      const { rowCount } = await pool.query('select 1 from tasks where id = $1', [cursor]);
      if (rowCount === 0) throw new HttpError(400, 'invalid_cursor', 'The cursor is not valid');
      values.push(cursor);
      conditions.push(
        `(created_at, id) < (select created_at, id from tasks where id = $${values.length})`,
      );
    }

    // One extra row shows whether there is another page.
    values.push(limit + 1);
    const { rows } = await pool.query<TaskSummaryRow>(
      `select ${SUMMARY_COLUMNS} from tasks
       ${conditions.length > 0 ? `where ${conditions.join(' and ')}` : ''}
       order by created_at desc, id desc
       limit $${values.length}`,
      values,
    );

    const items = rows.slice(0, limit);
    return {
      items: items.map(toTaskSummary),
      nextCursor: rows.length > limit ? items.at(-1)!.id : null,
    };
  });
}
