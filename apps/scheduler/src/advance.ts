import { transaction, type Pool, type PoolClient } from '@pulse/db';
import { INPUT, referencedSources, resolveReferences } from '@pulse/shared';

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
  await skipUnreachableSteps(client, runIds);
  await finishRuns(client, runIds);

  // Only the tasks seen above. Any that finished since then are left for the next round.
  const { rowCount } = await client.query(
    'update tasks set advanced_at = now() where id = any($1) and workflow_run_id = any($2)',
    [finished.map(({ id }) => id), runIds],
  );
  return rowCount ?? 0;
}

interface ReadyStep {
  id: string;
  workflow_run_id: string;
  payload: unknown;
}

async function startReadySteps(client: PoolClient, runIds: string[]): Promise<void> {
  const { rows: ready } = await client.query<ReadyStep>(
    `select id, workflow_run_id, payload from tasks
     where workflow_run_id = any($1) and status = 'BLOCKED'
       and not exists (
         select from task_dependencies
         join tasks as dependency on dependency.id = depends_on_id
         where task_id = tasks.id and dependency.status <> 'COMPLETED'
       )`,
    [runIds],
  );
  if (ready.length === 0) return;

  const sources = await loadSources(client, ready);
  const started: { id: string; payload: unknown }[] = [];
  const failed: { id: string; error: string }[] = [];
  for (const { id, workflow_run_id, payload } of ready) {
    try {
      const resolved = resolveReferences(payload, sources.get(workflow_run_id) ?? new Map());
      started.push({ id, payload: resolved });
    } catch (error) {
      failed.push({ id, error: `Could not fill in the payload: ${(error as Error).message}` });
    }
  }

  // Checking the status again leaves alone steps that were cancelled in the meantime.
  await client.query(
    `update tasks set status = 'PENDING', run_at = now(), payload = step.payload
     from jsonb_to_recordset($1) as step (id uuid, payload jsonb)
     where tasks.id = step.id and status = 'BLOCKED'`,
    [JSON.stringify(started)],
  );
  await client.query(
    `update tasks set status = 'DEAD_LETTER', error = step.error, finished_at = now()
     from jsonb_to_recordset($1) as step (id uuid, error text)
     where tasks.id = step.id and status = 'BLOCKED'`,
    [JSON.stringify(failed)],
  );
}

/** Loads the values that the steps refer to, by run and then by source. */
async function loadSources(
  client: PoolClient,
  steps: ReadyStep[],
): Promise<Map<string, Map<string, unknown>>> {
  const names = new Set(steps.flatMap(({ payload }) => [...referencedSources(payload)]));
  const sources = new Map<string, Map<string, unknown>>();
  if (names.size === 0) return sources;

  const { rows } = await client.query<{ run_id: string; source: string; value: unknown }>(
    `select id as run_id, $3 as source, input as value from workflow_runs where id = any($1)
     union all
     select workflow_run_id, workflow_step, result from tasks
     where workflow_run_id = any($1) and workflow_step = any($2) and status = 'COMPLETED'`,
    [steps.map((step) => step.workflow_run_id), [...names], INPUT],
  );
  for (const { run_id, source, value } of rows) {
    const values = sources.get(run_id) ?? new Map<string, unknown>();
    sources.set(run_id, values.set(source, value));
  }
  return sources;
}

/**
 * Skips steps that can no longer run, because one before them did not complete. This only looks one
 * step ahead: a skipped step is itself a finished task, so the next round skips what comes after it.
 * Steps that do not depend on the failure still run.
 */
async function skipUnreachableSteps(client: PoolClient, runIds: string[]): Promise<void> {
  await client.query(
    `update tasks set status = 'SKIPPED', finished_at = now()
     where workflow_run_id = any($1) and status = 'BLOCKED'
       and exists (
         select from task_dependencies
         join tasks as dependency on dependency.id = depends_on_id
         where task_id = tasks.id and dependency.status in ('DEAD_LETTER', 'CANCELLED', 'SKIPPED')
       )`,
    [runIds],
  );
}

async function finishRuns(client: PoolClient, runIds: string[]): Promise<void> {
  await client.query(
    `update workflow_runs set
       finished_at = now(),
       status = case
         when finished.all_completed then 'COMPLETED'
         when cancel_requested_at is not null then 'CANCELLED'
         else 'FAILED'
       end
     from (
       select workflow_run_id, bool_and(status = 'COMPLETED') as all_completed from tasks
       where workflow_run_id = any($1)
       group by workflow_run_id
       having bool_and(status in ('COMPLETED', 'DEAD_LETTER', 'CANCELLED', 'SKIPPED'))
     ) as finished
     where id = finished.workflow_run_id and status = 'RUNNING'`,
    [runIds],
  );
}
