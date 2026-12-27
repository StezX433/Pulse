import type { Pool } from '@pulse/db';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { HttpError } from '../errors.js';
import { storeJson } from '../json.js';
import { TASK_COLUMNS, taskSettingsSchema, toTask, type TaskRow } from './model.js';

const bodySchema = taskSettingsSchema.extend({
  runAt: z.iso
    .datetime({ offset: true })
    .transform((value) => new Date(value))
    .optional(),
});

const headersSchema = z.object({
  'idempotency-key': z.string().min(1).max(255).optional(),
});

type NewTask = z.infer<typeof bodySchema>;

export function createTaskRoute(app: FastifyInstance, pool: Pool) {
  app.post('/tasks', async (request, reply) => {
    const { 'idempotency-key': idempotencyKey } = headersSchema.parse(request.headers);
    const newTask = bodySchema.parse(request.body);

    const created = await insertTask(pool, newTask, idempotencyKey);
    if (created) return reply.code(201).send(toTask(created));

    const existing = await findRepeatedTask(pool, newTask, idempotencyKey!);
    return reply.code(200).send(toTask(existing));
  });
}

/** Returns undefined if a task with this idempotency key already exists. */
async function insertTask(
  pool: Pool,
  task: NewTask,
  idempotencyKey: string | undefined,
): Promise<TaskRow | undefined> {
  const { rows } = await storeJson(
    pool.query<TaskRow>(
      `insert into tasks (
         type, payload, priority, run_at, max_attempts, timeout_seconds,
         idempotency_key, request_hash
       )
       values ($1, $2, $3, coalesce($4, now()), $5, $6, $7, ${hashOf('$8')})
       on conflict (idempotency_key) do nothing
       returning ${TASK_COLUMNS}`,
      [
        task.type,
        JSON.stringify(task.payload),
        task.priority,
        task.runAt,
        task.maxAttempts,
        task.timeoutSeconds,
        idempotencyKey,
        idempotencyKey === undefined ? null : JSON.stringify(task),
      ],
    ),
  );
  return rows[0];
}

async function findRepeatedTask(
  pool: Pool,
  task: NewTask,
  idempotencyKey: string,
): Promise<TaskRow> {
  const { rows } = await pool.query<TaskRow & { same_request: boolean }>(
    `select ${TASK_COLUMNS}, request_hash = ${hashOf('$2')} as same_request
     from tasks where idempotency_key = $1`,
    [idempotencyKey, JSON.stringify(task)],
  );
  const existing = rows[0]!;
  if (!existing.same_request) {
    throw new HttpError(
      422,
      'idempotency_key_reused',
      'This idempotency key was already used for a different request',
    );
  }
  return existing;
}

/** Converting to jsonb first makes the hash independent of key order. */
function hashOf(parameter: string): string {
  return `sha256(convert_to(${parameter}::jsonb::text, 'UTF8'))`;
}
