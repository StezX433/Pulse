import { createPool } from '@pulse/db';
import { serveMetrics } from '@pulse/metrics';
import { setTimeout as sleep } from 'node:timers/promises';
import { pino } from 'pino';
import { advanceWorkflows } from './advance.js';
import { loadConfig } from './config.js';
import { dispatchDueTasks } from './dispatch.js';
import { createMetrics } from './metrics.js';
import { recoverAbandonedTasks } from './recover.js';
import { announceChange, createRedis } from './redis.js';
import { repeat } from './repeat.js';
import { resendLostTasks } from './resend.js';
import { runDueSchedules } from './schedules.js';

const REDIS_WAIT_MS = 5_000;
const SCHEDULE_INTERVAL_MS = 1_000;
const RECOVER_INTERVAL_MS = 2_000;
const RESEND_INTERVAL_MS = 10_000;
const RESEND_AFTER_MS = 60_000;

const config = loadConfig(process.env);
const log = pino({ level: config.LOG_LEVEL });
const pool = createPool(config.DATABASE_URL, (error) => {
  log.error({ err: error }, 'idle database connection failed');
});
const redis = createRedis(config.REDIS_URL, (error) => {
  log.error({ err: error }, 'redis connection failed');
});

const stopping = new AbortController();
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    log.info({ signal }, 'shutting down');
    stopping.abort();
  });
}

const metrics = createMetrics(pool);
const metricsServer =
  config.METRICS_PORT === undefined
    ? undefined
    : await serveMetrics(metrics.registry, {
        host: config.METRICS_HOST,
        port: config.METRICS_PORT,
      });

// Reconnects by itself. While Redis is down, jobs that need it fail and try again, but the others must
// run, so this does not wait for long.
const connected = redis.connect().catch(() => undefined);
await Promise.race([connected, sleep(REDIS_WAIT_MS, undefined, { ref: false })]);
log.info('scheduler started');

/** Runs a job again and again until the scheduler stops. */
function runJob(name: string, intervalMs: number, job: () => Promise<void>): Promise<void> {
  return repeat(() => metrics.observe(name, job), {
    intervalMs,
    signal: stopping.signal,
    onError: (error) => log.error({ err: error, job: name }, 'job failed'),
  });
}

await Promise.all([
  runJob('dispatch', config.DISPATCH_INTERVAL_MS, async () => {
    // First, so that steps which become ready are queued right away.
    const advanced = await advanceWorkflows(pool);
    const count = await dispatchDueTasks(pool, redis);
    metrics.countTasks('queued', count);
    if (count > 0) log.info({ count }, 'queued due tasks');
    if (advanced + count > 0) await announceChange(redis);
  }),
  runJob('schedules', SCHEDULE_INTERVAL_MS, async () => {
    const count = await runDueSchedules(pool);
    metrics.countTasks('scheduled', count);
    if (count === 0) return;
    log.info({ count }, 'ran due schedules');
    await announceChange(redis);
  }),
  runJob('recover', RECOVER_INTERVAL_MS, async () => {
    const count = await recoverAbandonedTasks(pool);
    metrics.countTasks('recovered', count);
    if (count === 0) return;
    log.warn({ count }, 'recovered tasks from workers that stopped responding');
    await announceChange(redis);
  }),
  runJob('resend', RESEND_INTERVAL_MS, async () => {
    const count = await resendLostTasks(pool, redis, RESEND_AFTER_MS);
    metrics.countTasks('resent', count);
    if (count > 0) log.warn({ count }, 'sent lost tasks again');
  }),
]);

metricsServer?.close();
redis.destroy();
await pool.end();
log.info('scheduler stopped');
