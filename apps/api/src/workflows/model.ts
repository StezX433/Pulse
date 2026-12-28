import { findReferenceProblems, findWorkflowProblems } from '@pulse/shared';
import { z } from 'zod';
import { HttpError } from '../errors.js';
import { nameSchema } from '../names.js';
import { taskSettingsSchema } from '../tasks/model.js';

const stepKeySchema = z
  .string()
  .regex(
    /^[a-z0-9][a-z0-9_-]{0,49}$/,
    'Use 1-50 lowercase letters, digits, dashes or underscores, starting with a letter or digit',
  );

const stepSchema = taskSettingsSchema.extend({
  key: stepKeySchema,
  dependsOn: z.array(z.string()).default([]),
});

export type Step = z.infer<typeof stepSchema>;

export const workflowSchema = z.strictObject({
  name: nameSchema,
  steps: z
    .array(stepSchema)
    .min(1)
    .max(200)
    .superRefine((steps, context) => {
      for (const { path, message } of [
        ...findWorkflowProblems(steps),
        ...findReferenceProblems(steps),
      ]) {
        context.addIssue({ code: 'custom', path, message });
      }
    }),
});

export const idSchema = z.object({ id: z.uuid() });

export interface WorkflowRow {
  id: string;
  name: string;
  steps: Step[];
  created_at: Date;
  updated_at: Date;
}

export function toWorkflow(row: WorkflowRow) {
  return {
    id: row.id,
    name: row.name,
    steps: row.steps,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function workflowNotFound(): HttpError {
  return new HttpError(404, 'workflow_not_found', 'Workflow not found');
}
