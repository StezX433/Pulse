import type { Pool } from '@pulse/db';
import { TASK_PRIORITIES } from '@pulse/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { HttpError } from '../errors.js';
import { TASK_COLUMNS, taskTypeSchema, toTask, type TaskRow } from './model.js';

const bodySchema = z.strictObject({
  type: taskTypeSchema,
  payload: z.record(z.string(), z.unknown()).default({}),
  priority: z.enum(TASK_PRIORITIES).default('default'),
  runAt: z.iso
    .datetime({ offset: true })
    .transform((value) => new Date(value))
    .optional(),
  maxAttempts: z.int().min(1).max(20).default(3),
  timeoutSeconds: z.int().min(1).max(86_400).default(300),
});

type NewTask = z.infer<typeof bodySchema>;

export function createTaskRoute(app: FastifyInstance, pool: Pool) {
  app.post('/tasks', async (request, reply) => {
    const task = await insertTask(pool, bodySchema.parse(request.body));
    return reply.code(201).send(toTask(task));
  });
}

async function insertTask(pool: Pool, task: NewTask): Promise<TaskRow> {
  try {
    const { rows } = await pool.query<TaskRow>(
      `insert into tasks (type, payload, priority, run_at, max_attempts, timeout_seconds)
       values ($1, $2, $3, coalesce($4, now()), $5, $6)
       returning ${TASK_COLUMNS}`,
      [
        task.type,
        JSON.stringify(task.payload),
        task.priority,
        task.runAt,
        task.maxAttempts,
        task.timeoutSeconds,
      ],
    );
    return rows[0]!;
  } catch (error) {
    if (isUnstorableJson(error)) {
      throw new HttpError(
        400,
        'invalid_payload',
        'The payload contains text that cannot be stored, such as a null character',
      );
    }
    throw error;
  }
}

/** PostgreSQL's jsonb rejects some valid JSON: null characters and broken Unicode pairs. */
function isUnstorableJson(error: unknown): boolean {
  return (
    error instanceof Error && 'code' in error && (error.code === '22P05' || error.code === '22P02')
  );
}
