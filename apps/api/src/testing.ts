import { createPool, type Pool } from '@pulse/db';
import { createTestDatabase } from '@pulse/db/testing';
import type { InjectOptions } from 'fastify';
import { EventEmitter } from 'node:events';
import { buildApp } from './app.js';
import { createApiKey } from './auth/keys.js';

export interface ErrorBody {
  error: { code: string; issues?: { path: string; message: string }[] };
}

export type TestApi = Awaited<ReturnType<typeof startTestApi>>;

/** Runs the API in this process, with its own database. */
export async function startTestApi() {
  const db = await createTestDatabase();
  const pool: Pool = createPool(db.url, (error) => {
    throw error;
  });
  // Stands in for Redis.
  const emitter = new EventEmitter();
  const { app, metrics } = buildApp({
    pool,
    changes: {
      announce: () => void emitter.emit('change'),
      listen: (listener) => void emitter.on('change', listener),
      close: () => undefined,
    },
  });
  const { key: apiKey } = await createApiKey(pool, 'test');

  /** Sends a request with a valid API key. */
  async function call<T>(options: InjectOptions) {
    const response = await app.inject({
      ...options,
      headers: { authorization: `Bearer ${apiKey}`, ...options.headers },
    });
    return {
      status: response.statusCode,
      body: (response.body === '' ? undefined : response.json()) as T,
    };
  }

  async function stop() {
    await app.close();
    await pool.end();
    await db.drop();
  }

  return { app, metrics, pool, apiKey, call, stop };
}
