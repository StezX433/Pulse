import websocket from '@fastify/websocket';
import type { Pool } from '@pulse/db';
import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import { requireApiKey } from './auth/require-api-key.js';
import { handleError } from './errors.js';
import type { Registry } from '@pulse/metrics';
import type { Changes } from './live/changes.js';
import { liveRoute } from './live/route.js';
import { addMetrics } from './metrics.js';
import { scheduleRoutes } from './schedules/routes.js';
import { statsRoutes } from './stats/routes.js';
import { taskRoutes } from './tasks/routes.js';
import { workerRoutes } from './workers/routes.js';
import { workflowRoutes } from './workflows/routes.js';

interface AppOptions {
  pool: Pool;
  changes: Changes;
  logger?: FastifyServerOptions['logger'];
}

export function buildApp({ pool, changes, logger = false }: AppOptions): {
  app: FastifyInstance;
  metrics: Registry;
} {
  const app = Fastify({ logger });
  const metrics = addMetrics(app);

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

  // Clients only ever send their API key.
  app.register(websocket, { options: { maxPayload: 1024 } });
  app.register((live, _options, done) => {
    liveRoute(live, pool, changes);
    done();
  });

  app.register((secured, _options, done) => {
    requireApiKey(secured, pool);
    secured.addHook('onResponse', (request, reply, hookDone) => {
      if (request.method !== 'GET' && reply.statusCode < 300) changes.announce();
      hookDone();
    });
    taskRoutes(secured, pool);
    scheduleRoutes(secured, pool);
    workflowRoutes(secured, pool);
    workerRoutes(secured, pool);
    statsRoutes(secured, pool);
    done();
  });

  return { app, metrics };
}
