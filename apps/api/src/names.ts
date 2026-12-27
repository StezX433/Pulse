import { z } from 'zod';

export const nameSchema = z
  .string()
  .trim()
  .min(1)
  .max(200)
  // PostgreSQL cannot store null characters, and other control characters are only confusing.
  .regex(/^\P{C}*$/u, 'Control characters are not allowed');

/** True if a query failed because a value that must be unique already exists. */
export function isUniqueViolation(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === '23505';
}
