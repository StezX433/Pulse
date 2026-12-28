import { createPool } from '@pulse/db';
import { pino } from 'pino';
import { advanceWorkflows } from './advance.js';
import { loadConfig } from './config.js';
import { dispatchDueTasks } from './dispatch.js';
import { recoverAbandonedTasks } from './recover.js';
import { announceChange, createRedis } from './redis.js';
import { repeat } from './repeat.js';
import { resendLostTasks } from './resend.js';
import { runDueSchedules } from './schedules.js';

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

// Reconnects by itself. Until it succeeds, commands fail and the loops below try again.
redis.connect().catch(() => undefined);
log.info('scheduler started');

await Promise.all([
  repeat(
    async () => {
      // First, so that steps which become ready are queued right away.
      const advanced = await advanceWorkflows(pool);
      const count = await dispatchDueTasks(pool, redis);
      if (count > 0) log.info({ count }, 'queued due tasks');
      if (advanced + count > 0) await announceChange(redis);
    },
    {
      intervalMs: config.DISPATCH_INTERVAL_MS,
      signal: stopping.signal,
      onError: (error) => log.error({ err: error }, 'could not queue due tasks'),
    },
  ),
  repeat(
    async () => {
      const count = await runDueSchedules(pool);
      if (count === 0) return;
      log.info({ count }, 'ran due schedules');
      await announceChange(redis);
    },
    {
      intervalMs: SCHEDULE_INTERVAL_MS,
      signal: stopping.signal,
      onError: (error) => log.error({ err: error }, 'could not run due schedules'),
    },
  ),
  repeat(
    async () => {
      const count = await recoverAbandonedTasks(pool);
      if (count === 0) return;
      log.warn({ count }, 'recovered tasks from workers that stopped responding');
      await announceChange(redis);
    },
    {
      intervalMs: RECOVER_INTERVAL_MS,
      signal: stopping.signal,
      onError: (error) => log.error({ err: error }, 'could not check for abandoned tasks'),
    },
  ),
  repeat(
    async () => {
      const count = await resendLostTasks(pool, redis, RESEND_AFTER_MS);
      if (count > 0) log.warn({ count }, 'sent lost tasks again');
    },
    {
      intervalMs: RESEND_INTERVAL_MS,
      signal: stopping.signal,
      onError: (error) => log.error({ err: error }, 'could not check for lost tasks'),
    },
  ),
]);

redis.destroy();
await pool.end();
log.info('scheduler stopped');
