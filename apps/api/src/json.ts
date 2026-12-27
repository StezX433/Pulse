import { HttpError } from './errors.js';

/**
 * Wraps a query that stores JSON from a request. PostgreSQL's jsonb rejects some valid JSON: null
 * characters and broken Unicode pairs. That is the client's mistake, so it should not be a 500.
 */
export async function storeJson<T>(query: Promise<T>): Promise<T> {
  try {
    return await query;
  } catch (error) {
    const code = error instanceof Error && 'code' in error ? error.code : undefined;
    if (code === '22P05' || code === '22P02') {
      throw new HttpError(
        400,
        'invalid_payload',
        'The payload contains text that cannot be stored, such as a null character',
      );
    }
    throw error;
  }
}
