import type { PoolClient } from '@pulse/db';
import { randomUUID } from 'node:crypto';
import { storeJson } from '../json.js';
import type { WorkflowRow } from './model.js';

/** Creates a run and a task for each of its steps. Steps that wait for others start as BLOCKED. */
export async function startRun(
  client: PoolClient,
  workflow: WorkflowRow,
  input: Record<string, unknown>,
): Promise<string> {
  const run = await storeJson(
    client.query<{ id: string }>(
      `insert into workflow_runs (workflow_id, workflow_name, input)
       values ($1, $2, $3) returning id`,
      [workflow.id, workflow.name, JSON.stringify(input)],
    ),
  );
  const runId = run.rows[0]!.id;

  const taskIds = new Map(workflow.steps.map(({ key }) => [key, randomUUID()]));
  const tasks = workflow.steps.map((step, position) => ({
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
