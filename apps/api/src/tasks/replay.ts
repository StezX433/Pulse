import { transaction, type Pool, type PoolClient } from '@pulse/db';
import type { FastifyInstance } from 'fastify';
import { HttpError } from '../errors.js';
import { TASK_COLUMNS, taskIdSchema, taskNotFound, toTask, type TaskRow } from './model.js';

/**
 * Runs a dead-letter task again, with a full set of attempts. If it is a step of a workflow, the run
 * continues from there: steps that were skipped because of it get another chance.
 */
export function replayTaskRoute(app: FastifyInstance, pool: Pool) {
  app.post('/tasks/:id/replay', async (request) => {
    const { id } = taskIdSchema.parse(request.params);
    return transaction(pool, async (client) => {
      const { rows } = await client.query<{ workflow_run_id: string | null }>(
        'select workflow_run_id from tasks where id = $1',
        [id],
      );
      if (!rows[0]) throw taskNotFound();
      const runId = rows[0].workflow_run_id;
      if (runId) await reopenRun(client, runId);

      const task = await replayTask(client, id);
      if (runId) await unskipLaterSteps(client, id);
      return toTask(task);
    });
  });
}

/** Any error after this undoes it. The lock keeps the scheduler away until the replay is saved. */
async function reopenRun(client: PoolClient, runId: string): Promise<void> {
  const { rowCount } = await client.query(
    `update workflow_runs set status = 'RUNNING', finished_at = null
     where id = $1 and cancel_requested_at is null`,
    [runId],
  );
  if (rowCount === 0) {
    throw new HttpError(
      409,
      'run_cancelled',
      'The task belongs to a workflow run that was cancelled',
    );
  }
}

async function replayTask(client: PoolClient, id: string): Promise<TaskRow> {
  const replayed = await client.query<TaskRow>(
    `update tasks set
       status = 'PENDING', run_at = now(), uncounted_attempts = attempt,
       error = null, finished_at = null, advanced_at = null
     where id = $1 and status = 'DEAD_LETTER' and attempt > 0
     returning ${TASK_COLUMNS}`,
    [id],
  );
  if (replayed.rows[0]) return replayed.rows[0];

  const current = await client.query<{ status: string }>('select status from tasks where id = $1', [
    id,
  ]);
  const status = current.rows[0]?.status;
  throw new HttpError(
    409,
    'task_not_replayable',
    status === 'DEAD_LETTER'
      ? 'This step needs a value that an earlier step did not return, so it would fail again'
      : `Only DEAD_LETTER tasks can be replayed. This one is ${status}`,
  );
}

async function unskipLaterSteps(client: PoolClient, id: string): Promise<void> {
  await client.query(
    `with recursive later as (
       select task_id from task_dependencies where depends_on_id = $1
       union
       select task_dependencies.task_id from task_dependencies
       join later on depends_on_id = later.task_id
     )
     update tasks set status = 'BLOCKED', finished_at = null, advanced_at = null
     where id in (select task_id from later) and status = 'SKIPPED'`,
    [id],
  );
}
