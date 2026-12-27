import type { TaskPriority, TaskStatus } from '@pulse/shared';
import { z } from 'zod';
import { HttpError } from '../errors.js';

export const taskIdSchema = z.object({ id: z.uuid() });

export const taskTypeSchema = z
  .string()
  .regex(
    /^[a-z0-9][a-z0-9._-]{0,99}$/,
    'Use 1-100 lowercase letters, digits, dots, dashes or underscores, starting with a letter or digit',
  );

export const SUMMARY_COLUMNS = `
  id, type, priority, status, run_at, attempt, max_attempts, timeout_seconds, error, worker_id,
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
