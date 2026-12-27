import { Pool } from 'pg';

/** `onError` receives errors from idle connections, which would otherwise crash the process. */
export function createPool(databaseUrl: string, onError: (error: Error) => void): Pool {
  const pool = new Pool({ connectionString: databaseUrl, connectionTimeoutMillis: 5_000 });
  pool.on('error', onError);
  return pool;
}
