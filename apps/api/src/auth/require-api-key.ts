import type { Pool } from '@pulse/db';
import type { FastifyInstance } from 'fastify';
import { HttpError } from '../errors.js';
import { isActiveApiKey } from './keys.js';

/** Protects every route registered on `app`. */
export function requireApiKey(app: FastifyInstance, pool: Pool) {
  app.addHook('onRequest', async (request, reply) => {
    const key = /^Bearer (\S+)$/i.exec(request.headers.authorization ?? '')?.[1];
    if (key === undefined || !(await isActiveApiKey(pool, key))) {
      reply.header('www-authenticate', 'Bearer');
      throw new HttpError(401, 'unauthorized', 'A valid API key is required');
    }
  });
}
