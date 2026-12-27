import { createPool } from '@pulse/db';
import { buildApp } from './app.js';
import { loadConfig } from './config.js';

const config = loadConfig(process.env);
const pool = createPool(config.DATABASE_URL, (error) => {
  app.log.error({ err: error }, 'idle database connection failed');
});
const app = buildApp({ pool, logger: { level: config.LOG_LEVEL } });

app.addHook('onClose', () => pool.end());

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    app.log.info({ signal }, 'shutting down');
    void app.close();
  });
}

await app.listen({ host: config.HOST, port: config.PORT });
