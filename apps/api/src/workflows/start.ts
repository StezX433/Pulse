import type { PoolClient } from '@pulse/db';
import { INPUT, resolveReferences } from '@pulse/shared';
import { randomUUID } from 'node:crypto';
import { HttpError } from '../errors.js';
import { storeJson } from '../json.js';
import type { Step, WorkflowRow } from './model.js';

/** Creates a run and a task for each of its steps. Steps that wait for others start as BLOCKED. */
export async function startRun(
  client: PoolClient,
  workflow: WorkflowRow,
  input: Record<string, unknown>,
): Promise<string> {
  const steps = resolveInput(workflow.steps, input);
  const run = await storeJson(
    client.query<{ id: string }>(
      `insert into workflow_runs (workflow_id, workflow_name, input)
       values ($1, $2, $3) returning id`,
      [workflow.id, workflow.name, JSON.stringify(input)],
    ),
  );
  const runId = run.rows[0]!.id;

  const taskIds = new Map(workflow.steps.map(({ key }) => [key, randomUUID()]));
  const tasks = steps.map((step, position) => ({
    ...step,
    id: taskIds.get(step.key),
    position,
    status: step.dependsOn.length > 0 ? 'BLOCKED' : 'PENDING',
  }));
  await client.query(
    `insert into tasks (
       id, type, payload, priority, max_attempts, timeout_seconds, status,
       workflow_run_id, workflow_step, workflow_position
     )
     select id, type, payload, priority, "maxAttempts", "timeoutSeconds", status,
       $2, key, position
     from jsonb_to_recordset($1) as step (
       id uuid, type text, payload jsonb, priority text, "maxAttempts" int, "timeoutSeconds" int,
       status text, key text, position int
     )`,
    [JSON.stringify(tasks), runId],
  );

  const dependencies = workflow.steps.flatMap(({ key, dependsOn }) =>
    dependsOn.map((dependency) => [taskIds.get(key), taskIds.get(dependency)]),
  );
  await client.query(
    `insert into task_dependencies (task_id, depends_on_id)
     select * from unnest($1::uuid[], $2::uuid[])`,
    [dependencies.map(([task]) => task), dependencies.map(([, dependsOn]) => dependsOn)],
  );
  return runId;
}

/**
 * Fills in the payloads of the steps that start right away. The scheduler does the same for the other
 * steps later, once the results they need exist. Their use of the input is already checked here, so
 * that a missing value is reported now.
 */
function resolveInput(steps: Step[], input: Record<string, unknown>): Step[] {
  const sources = new Map([[INPUT, input]]);
  try {
    return steps.map((step) => {
      const payload = resolveReferences(step.payload, sources);
      return step.dependsOn.length === 0 ? { ...step, payload } : step;
    });
  } catch (error) {
    const { message } = error as Error;
    throw new HttpError(400, 'invalid_input', `The workflow needs a value: ${message}`);
  }
}
