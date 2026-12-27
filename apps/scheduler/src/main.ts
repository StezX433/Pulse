import { createPool } from '@pulse/db';
import { pino } from 'pino';
import { loadConfig } from './config.js';
import { createRedis } from './redis.js';
import { repeat } from './repeat.js';

const HEALTH_INTERVAL_MS = 10_000;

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

await repeat(
  async () => {
    await Promise.all([pool.query('select 1'), redis.ping()]);
    log.debug('connections are healthy');
  },
  {
    intervalMs: HEALTH_INTERVAL_MS,
    signal: stopping.signal,
    onError: (error) => log.error({ err: error }, 'health check failed'),
  },
);

redis.destroy();
await pool.end();
log.info('scheduler stopped');
