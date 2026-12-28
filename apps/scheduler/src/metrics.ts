import type { Pool } from '@pulse/db';
import { Counter, createRegistry, Gauge, Histogram } from '@pulse/metrics';

/** Finished tasks are left out: they only add up, and workers count them. */
const CURRENT_STATUSES = ['BLOCKED', 'PENDING', 'QUEUED', 'RUNNING', 'RETRYING', 'DEAD_LETTER'];

export function createMetrics(pool: Pool) {
  const registry = createRegistry();
  const registers = [registry];

  // Read from the database on each scrape, so every scheduler reports the same. Use max(), not sum().
  new Gauge({
    name: 'pulse_tasks',
    help: 'Tasks that have this status now',
    labelNames: ['status'],
    registers,
    async collect() {
      this.reset();
      const { rows } = await query<{ status: string; count: number }>(
        `select status, count(tasks.id)::int as count
         from unnest($1::text[]) as status left join tasks using (status) group by status`,
        [CURRENT_STATUSES],
      );
      for (const { status, count } of rows) this.set({ status }, count);
    },
  });
  new Gauge({
    name: 'pulse_queue_oldest_task_seconds',
    help: 'How long the first task in the queue has waited for a worker',
    registers,
    async collect() {
      this.remove();
      const { rows } = await query<{ age: number }>(
        `select coalesce(extract(epoch from now() - min(queued_at)), 0)::float8 as age
         from tasks where status = 'QUEUED'`,
      );
      for (const { age } of rows) this.set(age);
    },
  });
  new Gauge({
    name: 'pulse_workers_online',
    help: 'Workers that are sending heartbeats',
    registers,
    async collect() {
      this.remove();
      const { rows } = await query<{ count: number }>(
        `select count(*)::int as count from workers
         where stopped_at is null and last_seen_at >= now() - lease`,
      );
      for (const { count } of rows) this.set(count);
    },
  });

  const handled = new Counter({
    name: 'pulse_scheduler_tasks_total',
    help: 'Tasks handled by the scheduler: queued, scheduled, recovered from dead workers, or resent',
    labelNames: ['action'],
    registers,
  });
  const jobDuration = new Histogram({
    name: 'pulse_scheduler_job_duration_seconds',
    help: 'How long each run of a scheduler job took',
    labelNames: ['name'],
    buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
    registers,
  });
  const jobErrors = new Counter({
    name: 'pulse_scheduler_job_errors_total',
    help: 'Runs of a scheduler job that failed',
    labelNames: ['name'],
    registers,
  });

  /**
   * Without a database, the other metrics are still worth having. These are then missing, rather than
   * zero, which would look as if there were no workers.
   */
  async function query<Row extends object>(sql: string, values?: unknown[]) {
    try {
      return await pool.query<Row>(sql, values);
    } catch {
      return { rows: [] };
    }
  }

  return {
    registry,
    countTasks: (action: 'queued' | 'scheduled' | 'recovered' | 'resent', count: number) =>
      handled.inc({ action }, count),
    /** Runs a job and records how long it took and whether it failed. */
    async observe(job: string, work: () => Promise<void>): Promise<void> {
      jobErrors.inc({ name: job }, 0); // Makes the first error visible as an increase.
      const stop = jobDuration.startTimer({ name: job });
      try {
        await work();
      } catch (error) {
        jobErrors.inc({ name: job });
        throw error;
      } finally {
        stop();
      }
    },
  };
}
