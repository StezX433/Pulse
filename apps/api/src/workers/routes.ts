import type { Pool } from '@pulse/db';
import type { FastifyInstance } from 'fastify';

interface WorkerRow {
  id: string;
  status: 'online' | 'offline' | 'stopped';
  concurrency: number;
  running_tasks: number;
  started_at: Date;
  last_seen_at: Date;
  stopped_at: Date | null;
}

export function toWorker(row: WorkerRow) {
  return {
    id: row.id,
    /** "offline" means that the worker crashed or lost its connection. */
    status: row.status,
    concurrency: row.concurrency,
    runningTasks: row.running_tasks,
    startedAt: row.started_at,
    lastSeenAt: row.last_seen_at,
    stoppedAt: row.stopped_at,
  };
}

export function workerRoutes(app: FastifyInstance, pool: Pool) {
  /** Workers that are online, followed by those that went away in the last day. */
  app.get('/workers', async () => {
    const { rows } = await pool.query<WorkerRow>(
      `select id, concurrency, started_at, last_seen_at, stopped_at, state.status,
         case when state.status = 'online' then running_tasks else 0 end as running_tasks
       from workers, lateral (
         select case
           when stopped_at is not null then 'stopped'
           when last_seen_at < now() - lease then 'offline'
           else 'online'
         end as status
       ) as state
       where state.status = 'online' or last_seen_at > now() - interval '1 day'
       order by state.status <> 'online',
         -- Sorting working ones by heartbeat would make them jump around.
         case when state.status = 'online' then started_at else last_seen_at end desc, id
       limit 200`,
    );
    return { items: rows.map(toWorker) };
  });
}
