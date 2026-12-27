import type { Pool } from '@pulse/db';
import { TASK_PRIORITIES, TASK_STATUSES } from '@pulse/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { pageSchema, readPage } from '../page.js';
import { SUMMARY_COLUMNS, taskTypeSchema, toTaskSummary, type TaskSummaryRow } from './model.js';

const querySchema = pageSchema.extend({
  status: z.enum(TASK_STATUSES).optional(),
  type: taskTypeSchema.optional(),
  priority: z.enum(TASK_PRIORITIES).optional(),
  scheduleId: z.uuid().optional(),
});

export function listTasksRoute(app: FastifyInstance, pool: Pool) {
  app.get('/tasks', async (request) => {
    const { limit, cursor, scheduleId, ...filters } = querySchema.parse(request.query);
    const { rows, nextCursor } = await readPage<TaskSummaryRow>(pool, {
      table: 'tasks',
      columns: SUMMARY_COLUMNS,
      filters: { ...filters, schedule_id: scheduleId },
      limit,
      cursor,
    });
    return { items: rows.map(toTaskSummary), nextCursor };
  });
}
