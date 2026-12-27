import type { Pool } from '@pulse/db';
import type { FastifyInstance } from 'fastify';
import { createTaskRoute } from './create.js';
import { getTaskRoute } from './get.js';

export function taskRoutes(app: FastifyInstance, pool: Pool) {
  createTaskRoute(app, pool);
  getTaskRoute(app, pool);
}
