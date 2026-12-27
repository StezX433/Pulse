import { TASK_PRIORITIES, type TaskPriority, type TaskStatus } from '@pulse/shared';
import { z } from 'zod';
import { HttpError } from '../errors.js';

export const taskIdSchema = z.object({ id: z.uuid() });

export const taskTypeSchema = z
  .string()
  .regex(
    /^[a-z0-9][a-z0-9._-]{0,99}$/,
    'Use 1-100 lowercase letters, digits, dots, dashes or underscores, starting with a letter or digit',
  );

/** What to run and how. Used for single tasks and for the tasks that a schedule creates. */
export const taskSettingsSchema = z.strictObject({
  type: taskTypeSchema,
  payload: z.record(z.string(), z.unknown()).default({}),
  priority: z.enum(TASK_PRIORITIES).default('default'),
  maxAttempts: z.int().min(1).max(20).default(3),
  timeoutSeconds: z.int().min(1).max(86_400).default(300),
});

export type TaskSettings = z.infer<typeof taskSettingsSchema>;

export const SUMMARY_COLUMNS = `
  id, type, priority, status, run_at, attempt, max_attempts, timeout_seconds, error, worker_id,
  schedule_id, scheduled_for, workflow_run_id, workflow_step,
  created_at, updated_at, queued_at, started_at, cancel_requested_at, finished_at`;

export const TASK_COLUMNS = `${SUMMARY_COLUMNS}, payload, result`;

export interface TaskSummaryRow {
  id: string;
  type: string;
  priority: TaskPriority;
  status: TaskStatus;
  run_at: Date;
  attempt: number;
  max_attempts: number;
  timeout_seconds: number;
  error: string | null;
  worker_id: string | null;
  schedule_id: string | null;
  scheduled_for: Date | null;
  workflow_run_id: string | null;
  workflow_step: string | null;
  created_at: Date;
  updated_at: Date;
  queued_at: Date | null;
  started_at: Date | null;
  cancel_requested_at: Date | null;
  finished_at: Date | null;
}

export interface TaskRow extends TaskSummaryRow {
  payload: unknown;
  result: unknown;
}

/** Leaves out the payload and result, which can be large. */
export function toTaskSummary(row: TaskSummaryRow) {
  return {
    id: row.id,
    type: row.type,
    priority: row.priority,
    status: row.status,
    runAt: row.run_at,
    attempt: row.attempt,
    maxAttempts: row.max_attempts,
    timeoutSeconds: row.timeout_seconds,
    error: row.error,
    workerId: row.worker_id,
    scheduleId: row.schedule_id,
    scheduledFor: row.scheduled_for,
    workflowRunId: row.workflow_run_id,
    workflowStep: row.workflow_step,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    queuedAt: row.queued_at,
    startedAt: row.started_at,
    cancelRequestedAt: row.cancel_requested_at,
    finishedAt: row.finished_at,
  };
}

export function toTask(row: TaskRow) {
  return { ...toTaskSummary(row), payload: row.payload, result: row.result };
}

export function taskNotFound(): HttpError {
  return new HttpError(404, 'task_not_found', 'Task not found');
}
