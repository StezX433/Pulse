import { createRegistry, Gauge, Histogram, type Registry } from '@pulse/metrics';
import type { FastifyInstance } from 'fastify';

/** Records every request. Must be called before the routes are added. */
export function addMetrics(app: FastifyInstance): Registry {
  const registry = createRegistry();
  const duration = new Histogram({
    name: 'pulse_http_request_duration_seconds',
    help: 'How long the API took to answer',
    labelNames: ['method', 'route', 'status'],
    buckets: [0.001, 0.0025, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
    registers: [registry],
  });
  new Gauge({
    name: 'pulse_live_connections',
    help: 'Dashboards that are connected for live updates',
    registers: [registry],
    collect() {
      this.set(app.websocketServer.clients.size);
    },
  });

  app.addHook('onResponse', (request, reply, done) => {
    duration.observe(
      {
        method: request.method,
        // The pattern, such as /tasks/:id. Using the real path would add a series for every task.
        route: request.routeOptions.url ?? 'unknown',
        status: reply.statusCode,
      },
      reply.elapsedTime / 1000,
    );
    done();
  });
  return registry;
}
