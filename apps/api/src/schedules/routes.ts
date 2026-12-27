import { transaction, type Pool } from '@pulse/db';
import { nextRun } from '@pulse/shared';
import type { FastifyInstance } from 'fastify';
import { HttpError } from '../errors.js';
import { storeJson } from '../json.js';
import { isUniqueViolation } from '../names.js';
import {
  newScheduleSchema,
  scheduleChangesSchema,
  scheduleIdSchema,
  toSchedule,
  type NewSchedule,
  type ScheduleRow,
} from './model.js';

export function scheduleRoutes(app: FastifyInstance, pool: Pool) {
  app.post('/schedules', async (request, reply) => {
    const schedule = newScheduleSchema.parse(request.body);
    const { rows } = await saveSchedule(
      pool.query<ScheduleRow>(
        `insert into schedules (
           name, cron, timezone, next_run_at,
           task_type, payload, priority, max_attempts, timeout_seconds, missed_runs
         )
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         returning *`,
        toValues(schedule, nextRun(schedule.cron, schedule.timezone, new Date())),
      ),
    );
    return reply.code(201).send(toSchedule(rows[0]!));
  });

  app.get('/schedules', async () => {
    const { rows } = await pool.query<ScheduleRow>('select * from schedules order by name');
    return { items: rows.map(toSchedule) };
  });

  app.get('/schedules/:id', async (request) => {
    const { id } = scheduleIdSchema.parse(request.params);
    const { rows } = await pool.query<ScheduleRow>('select * from schedules where id = $1', [id]);
    if (!rows[0]) throw scheduleNotFound();
    return toSchedule(rows[0]);
  });

  app.patch('/schedules/:id', async (request) => {
    const { id } = scheduleIdSchema.parse(request.params);
    const changes = scheduleChangesSchema.parse(request.body);

    return transaction(pool, async (client) => {
      // The lock keeps the scheduler from moving next_run_at in between.
      const current = await client.query<ScheduleRow>(
        'select * from schedules where id = $1 for update',
        [id],
      );
      const row = current.rows[0];
      if (!row) throw scheduleNotFound();

      const { cron = row.cron, timezone = row.timezone } = changes;
      const { name = row.name, task = toSchedule(row).task } = changes;
      const { missedRuns = row.missed_runs } = changes;
      const timingChanged = cron !== row.cron || timezone !== row.timezone;
      const next = timingChanged ? nextRun(cron, timezone, new Date()) : row.next_run_at;

      const { rows } = await saveSchedule(
        client.query<ScheduleRow>(
          `update schedules set
             name = $1, cron = $2, timezone = $3, next_run_at = $4,
             task_type = $5, payload = $6, priority = $7, max_attempts = $8, timeout_seconds = $9,
             missed_runs = $10
           where id = $11
           returning *`,
          [...toValues({ name, cron, timezone, missedRuns, task }, next), id],
        ),
      );
      return toSchedule(rows[0]!);
    });
  });

  app.post('/schedules/:id/pause', async (request) => {
    const { id } = scheduleIdSchema.parse(request.params);
    const { rows } = await pool.query<ScheduleRow>(
      'update schedules set paused_at = coalesce(paused_at, now()) where id = $1 returning *',
      [id],
    );
    if (!rows[0]) throw scheduleNotFound();
    return toSchedule(rows[0]);
  });

  /** Runs that were due during the pause are not made up for. */
  app.post('/schedules/:id/resume', async (request) => {
    const { id } = scheduleIdSchema.parse(request.params);
    return transaction(pool, async (client) => {
      const current = await client.query<ScheduleRow>(
        'select * from schedules where id = $1 for update',
        [id],
      );
      const row = current.rows[0];
      if (!row) throw scheduleNotFound();
      if (!row.paused_at) return toSchedule(row);

      const { rows } = await client.query<ScheduleRow>(
        'update schedules set paused_at = null, next_run_at = $2 where id = $1 returning *',
        [id, nextRun(row.cron, row.timezone, new Date())],
      );
      return toSchedule(rows[0]!);
    });
  });

  /** Tasks that the schedule already created are kept. */
  app.delete('/schedules/:id', async (request, reply) => {
    const { id } = scheduleIdSchema.parse(request.params);
    const { rowCount } = await pool.query('delete from schedules where id = $1', [id]);
    if (rowCount === 0) throw scheduleNotFound();
    return reply.code(204).send();
  });
}

function toValues(schedule: NewSchedule, next: Date | null): unknown[] {
  const { name, cron, timezone, missedRuns, task } = schedule;
  return [
    name,
    cron,
    timezone,
    next,
    task.type,
    JSON.stringify(task.payload),
    task.priority,
    task.maxAttempts,
    task.timeoutSeconds,
    missedRuns,
  ];
}

async function saveSchedule<T>(query: Promise<T>): Promise<T> {
  try {
    return await storeJson(query);
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new HttpError(409, 'schedule_name_taken', 'Another schedule already has this name');
    }
    throw error;
  }
}

function scheduleNotFound(): HttpError {
  return new HttpError(404, 'schedule_not_found', 'Schedule not found');
}
