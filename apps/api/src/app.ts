import type { Pool } from '@pulse/db';
import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import { requireApiKey } from './auth/require-api-key.js';
import { handleError } from './errors.js';
import { scheduleRoutes } from './schedules/routes.js';
import { taskRoutes } from './tasks/routes.js';
import { workflowRoutes } from './workflows/routes.js';

interface AppOptions {
  pool: Pool;
  logger?: FastifyServerOptions['logger'];
}

export function buildApp({ pool, logger = false }: AppOptions): FastifyInstance {
  const app = Fastify({ logger });

  app.setErrorHandler(handleError);
  app.setNotFoundHandler((_request, reply) =>
    reply.code(404).send({ error: { code: 'not_found', message: 'Route not found' } }),
  );

  app.get('/health', async (request, reply) => {
    try {
      await pool.query('select 1');
      return { status: 'ok' };
    } catch (error) {
      request.log.error({ err: error }, 'health check failed');
      return reply.code(503).send({ status: 'unavailable' });
    }
  });

  app.register((secured, _options, done) => {
    requireApiKey(secured, pool);
    taskRoutes(secured, pool);
    scheduleRoutes(secured, pool);
    workflowRoutes(secured, pool);
    done();
  });

  return app;
}
