import { transaction, type Pool, type PoolClient } from '@pulse/db';

const BATCH_SIZE = 500;

/**
 * Moves workflows forward: looks at tasks that have finished, starts the steps that were waiting for
 * them, and ends runs that have nothing left to do. Returns how many finished tasks it looked at.
 *
 * A task counts as looked at only once the results are saved, so a crash here loses nothing. All
 * decisions are based on the current state of the whole run, so looking twice does no harm.
 */
export async function advanceWorkflows(pool: Pool): Promise<number> {
  let total = 0;
  for (;;) {
    const count = await transaction(pool, advanceBatch);
    if (count === 0) return total;
    total += count;
  }
}

async function advanceBatch(client: PoolClient): Promise<number> {
  const { rows: finished } = await client.query<{ id: string; workflow_run_id: string }>(
    `select id, workflow_run_id from tasks
     where workflow_run_id is not null and advanced_at is null
       and status in ('COMPLETED', 'DEAD_LETTER', 'CANCELLED', 'SKIPPED')
     order by finished_at
     limit $1`,
    [BATCH_SIZE],
  );
  if (finished.length === 0) return 0;

  // One scheduler at a time works on a run. The others leave it alone.
  const { rows: locked } = await client.query<{ id: string }>(
    'select id from workflow_runs where id = any($1) for update skip locked',
    [finished.map((task) => task.workflow_run_id)],
  );
  const runIds = locked.map(({ id }) => id);
  if (runIds.length === 0) return 0;

  await startReadySteps(client, runIds);
  await finishRuns(client, runIds);

  // Only the tasks seen above. Any that finished since then are left for the next round.
  const { rowCount } = await client.query(
    'update tasks set advanced_at = now() where id = any($1) and workflow_run_id = any($2)',
    [finished.map(({ id }) => id), runIds],
  );
  return rowCount ?? 0;
}

async function startReadySteps(client: PoolClient, runIds: string[]): Promise<void> {
  await client.query(
    `update tasks set status = 'PENDING', run_at = now()
     where workflow_run_id = any($1) and status = 'BLOCKED'
       and not exists (
         select from task_dependencies
         join tasks as dependency on dependency.id = depends_on_id
         where task_id = tasks.id and dependency.status <> 'COMPLETED'
       )`,
    [runIds],
  );
}

async function finishRuns(client: PoolClient, runIds: string[]): Promise<void> {
  await client.query(
    `update workflow_runs set status = 'COMPLETED', finished_at = now()
     where id = any($1) and status = 'RUNNING'
       and not exists (
         select from tasks where workflow_run_id = workflow_runs.id and status <> 'COMPLETED'
       )`,
    [runIds],
  );
}
