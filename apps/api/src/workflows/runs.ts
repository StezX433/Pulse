import { transaction, type Pool } from '@pulse/db';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { HttpError } from '../errors.js';
import { SUMMARY_COLUMNS, toTaskSummary, type TaskSummaryRow } from '../tasks/model.js';
import { idSchema, workflowNotFound, type WorkflowRow } from './model.js';
import { startRun } from './start.js';

const startSchema = z.strictObject({ input: z.record(z.string(), z.unknown()).default({}) });

interface RunRow {
  id: string;
  workflow_id: string | null;
  workflow_name: string;
  input: Record<string, unknown>;
  status: 'RUNNING' | 'COMPLETED' | 'FAILED' | 'CANCELLED';
  cancel_requested_at: Date | null;
  created_at: Date;
  finished_at: Date | null;
}

function toRun(row: RunRow) {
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

  app.get('/runs/:id', async (request) => {
    const { id } = idSchema.parse(request.params);
    return getRun(pool, id);
  });
}

async function getRun(pool: Pool, id: string) {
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
  if (!runs.rows[0]) throw new HttpError(404, 'run_not_found', 'Workflow run not found');
  return {
    ...toRun(runs.rows[0]),
    tasks: tasks.rows.map((row) => ({ ...toTaskSummary(row), dependsOn: row.depends_on })),
  };
}
