import { transaction, type Pool } from '@pulse/db';
import { statusesBefore } from '@pulse/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { HttpError } from '../errors.js';
import { pageSchema, readPage } from '../page.js';
import { CANCEL_TASK } from '../tasks/cancel.js';
import { SUMMARY_COLUMNS, toTaskSummary, type TaskSummaryRow } from '../tasks/model.js';
import { idSchema, workflowNotFound, type WorkflowRow } from './model.js';
import { startRun } from './start.js';

const startSchema = z.strictObject({ input: z.record(z.string(), z.unknown()).default({}) });

const RUN_STATUSES = ['RUNNING', 'COMPLETED', 'FAILED', 'CANCELLED'] as const;

const listSchema = pageSchema.extend({
  workflowId: z.uuid().optional(),
  status: z.enum(RUN_STATUSES).optional(),
});

interface RunRow {
  id: string;
  workflow_id: string | null;
  workflow_name: string;
  input: Record<string, unknown>;
  status: (typeof RUN_STATUSES)[number];
  cancel_requested_at: Date | null;
  created_at: Date;
  finished_at: Date | null;
}

export function toRun(row: RunRow) {
  return {
    id: row.id,
    workflowId: row.workflow_id,
    workflowName: row.workflow_name,
    status: row.status,
    input: row.input,
    cancelRequestedAt: row.cancel_requested_at,
    createdAt: row.created_at,
    finishedAt: row.finished_at,
  };
}

export function runRoutes(app: FastifyInstance, pool: Pool) {
  app.post('/workflows/:id/runs', async (request, reply) => {
    const { id } = idSchema.parse(request.params);
    const { input } = startSchema.parse(request.body ?? {});

    const runId = await transaction(pool, async (client) => {
      const { rows } = await client.query<WorkflowRow>('select * from workflows where id = $1', [
        id,
      ]);
      if (!rows[0]) throw workflowNotFound();
      return startRun(client, rows[0], input);
    });
    return reply.code(201).send(await getRun(pool, runId));
  });

  app.get('/runs', async (request) => {
    const { limit, cursor, status, workflowId } = listSchema.parse(request.query);
    const { rows, nextCursor } = await readPage<RunRow>(pool, {
      table: 'workflow_runs',
      columns: '*',
      filters: { status, workflow_id: workflowId },
      limit,
      cursor,
    });
    return { items: rows.map(toRun), nextCursor };
  });

  app.get('/runs/:id', async (request) => {
    const { id } = idSchema.parse(request.params);
    return getRun(pool, id);
  });

  /**
   * Cancels every step that has not finished. Running steps take a few seconds to stop, and the run
   * itself becomes CANCELLED after that.
   */
  app.post('/runs/:id/cancel', async (request, reply) => {
    const { id } = idSchema.parse(request.params);
    await transaction(pool, async (client) => {
      const { rows } = await client.query<RunRow>(
        'select * from workflow_runs where id = $1 for update',
        [id],
      );
      const run = rows[0];
      if (!run) throw runNotFound();
      if (run.status === 'CANCELLED') return;
      if (run.status !== 'RUNNING') {
        throw new HttpError(
          409,
          'run_not_cancellable',
          `A run with status ${run.status} cannot be cancelled`,
        );
      }

      await client.query(
        'update workflow_runs set cancel_requested_at = coalesce(cancel_requested_at, now()) where id = $1',
        [id],
      );
      // Workers renew their leases in the same order, so the two cannot deadlock.
      await client.query(
        `with unfinished as (
           select id from tasks where workflow_run_id = $1 and status = any($2)
           order by id for update
         )
         update tasks set ${CANCEL_TASK}
         from unfinished where tasks.id = unfinished.id`,
        [id, statusesBefore('CANCELLED')],
      );
    });

    const run = await getRun(pool, id);
    return reply.code(run.status === 'RUNNING' ? 202 : 200).send(run);
  });
}

function runNotFound(): HttpError {
  return new HttpError(404, 'run_not_found', 'Workflow run not found');
}

export async function getRun(pool: Pool, id: string) {
  const [runs, tasks] = await Promise.all([
    pool.query<RunRow>('select * from workflow_runs where id = $1', [id]),
    pool.query<TaskSummaryRow & { depends_on: string[] }>(
      `select ${SUMMARY_COLUMNS}, array(
         select dependency.workflow_step
         from task_dependencies
         join tasks as dependency on dependency.id = depends_on_id
         where task_id = tasks.id
         order by dependency.workflow_position
       ) as depends_on
       from tasks where workflow_run_id = $1 order by workflow_position`,
      [id],
    ),
  ]);
  if (!runs.rows[0]) throw runNotFound();
  return {
    ...toRun(runs.rows[0]),
    tasks: tasks.rows.map((row) => ({ ...toTaskSummary(row), dependsOn: row.depends_on })),
  };
}
