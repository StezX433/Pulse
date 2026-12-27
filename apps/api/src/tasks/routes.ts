import type { Pool } from '@pulse/db';
import type { FastifyInstance } from 'fastify';
import { cancelTaskRoute } from './cancel.js';
import { createTaskRoute } from './create.js';
import { getTaskRoute } from './get.js';
import { listTasksRoute } from './list.js';
import { replayTaskRoute } from './replay.js';

export function taskRoutes(app: FastifyInstance, pool: Pool) {
  createTaskRoute(app, pool);
  getTaskRoute(app, pool);
  listTasksRoute(app, pool);
  cancelTaskRoute(app, pool);
  replayTaskRoute(app, pool);
}
