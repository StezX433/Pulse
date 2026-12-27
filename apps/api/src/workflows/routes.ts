import type { Pool } from '@pulse/db';
import type { FastifyInstance } from 'fastify';
import { HttpError } from '../errors.js';
import { storeJson } from '../json.js';
import { isUniqueViolation } from '../names.js';
import { idSchema, toWorkflow, workflowSchema, type WorkflowRow } from './model.js';

export function workflowRoutes(app: FastifyInstance, pool: Pool) {
  app.post('/workflows', async (request, reply) => {
    const { name, steps } = workflowSchema.parse(request.body);
    const { rows } = await saveWorkflow(
      pool.query<WorkflowRow>('insert into workflows (name, steps) values ($1, $2) returning *', [
        name,
        JSON.stringify(steps),
      ]),
    );
    return reply.code(201).send(toWorkflow(rows[0]!));
  });

  app.get('/workflows', async () => {
    const { rows } = await pool.query<WorkflowRow>('select * from workflows order by name');
    return { items: rows.map(toWorkflow) };
  });

  app.get('/workflows/:id', async (request) => {
    const { id } = idSchema.parse(request.params);
    const { rows } = await pool.query<WorkflowRow>('select * from workflows where id = $1', [id]);
    if (!rows[0]) throw workflowNotFound();
    return toWorkflow(rows[0]);
  });

  app.put('/workflows/:id', async (request) => {
    const { id } = idSchema.parse(request.params);
    const { name, steps } = workflowSchema.parse(request.body);
    const { rows } = await saveWorkflow(
      pool.query<WorkflowRow>(
        'update workflows set name = $2, steps = $3 where id = $1 returning *',
        [id, name, JSON.stringify(steps)],
      ),
    );
    if (!rows[0]) throw workflowNotFound();
    return toWorkflow(rows[0]);
  });

  /** Runs of the workflow are kept, and continue. */
  app.delete('/workflows/:id', async (request, reply) => {
    const { id } = idSchema.parse(request.params);
    const { rowCount } = await pool.query('delete from workflows where id = $1', [id]);
    if (rowCount === 0) throw workflowNotFound();
    return reply.code(204).send();
  });
}

async function saveWorkflow<T>(query: Promise<T>): Promise<T> {
  try {
    return await storeJson(query);
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new HttpError(409, 'workflow_name_taken', 'Another workflow already has this name');
    }
    throw error;
  }
}

export function workflowNotFound(): HttpError {
  return new HttpError(404, 'workflow_not_found', 'Workflow not found');
}
