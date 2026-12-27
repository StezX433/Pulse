import { findCronProblem, isTimezone, type TaskPriority } from '@pulse/shared';
import { z } from 'zod';
import { taskSettingsSchema } from '../tasks/model.js';

/** What to do about runs that are more than a minute late: create one task for all of them, or none. */
const MISSED_RUN_POLICIES = ['run_once', 'skip'] as const;

const cronSchema = z
  .string()
  .max(100)
  .superRefine((cron, context) => {
    const problem = findCronProblem(cron);
    if (problem) context.addIssue({ code: 'custom', message: problem });
  });

export const newScheduleSchema = z.strictObject({
  // PostgreSQL cannot store null characters, and other control characters are only confusing.
  name: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .regex(/^\P{C}*$/u, 'Control characters are not allowed'),
  cron: cronSchema,
  timezone: z.string().refine(isTimezone, 'Use a time zone such as "Asia/Kolkata"').default('UTC'),
  missedRuns: z.enum(MISSED_RUN_POLICIES).default('run_once'),
  task: taskSettingsSchema,
});

export type NewSchedule = z.infer<typeof newScheduleSchema>;

/** Every field is optional. "task" is replaced as a whole. */
export const scheduleChangesSchema = z
  .strictObject({
    name: newScheduleSchema.shape.name,
    cron: newScheduleSchema.shape.cron,
    timezone: newScheduleSchema.shape.timezone.unwrap(),
    missedRuns: newScheduleSchema.shape.missedRuns.unwrap(),
    task: newScheduleSchema.shape.task,
  })
  .partial();

export const scheduleIdSchema = z.object({ id: z.uuid() });

export interface ScheduleRow {
  id: string;
  name: string;
  cron: string;
  timezone: string;
  missed_runs: (typeof MISSED_RUN_POLICIES)[number];
  paused_at: Date | null;
  task_type: string;
  payload: Record<string, unknown>;
  priority: TaskPriority;
  max_attempts: number;
  timeout_seconds: number;
  next_run_at: Date | null;
  last_run_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

export function toSchedule(row: ScheduleRow) {
  return {
    id: row.id,
    name: row.name,
    cron: row.cron,
    timezone: row.timezone,
    missedRuns: row.missed_runs,
    pausedAt: row.paused_at,
    task: {
      type: row.task_type,
      payload: row.payload,
      priority: row.priority,
      maxAttempts: row.max_attempts,
      timeoutSeconds: row.timeout_seconds,
    },
    // A paused schedule keeps its old time, which would be misleading.
    nextRunAt: row.paused_at ? null : row.next_run_at,
    lastRunAt: row.last_run_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
