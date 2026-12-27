import { randomUUID } from 'node:crypto';
import { Client, DatabaseError } from 'pg';
import { migrate } from './migrate.js';

const SERVER_URL = process.env.TEST_DATABASE_URL ?? 'postgres://pulse:pulse@127.0.0.1:5432/pulse';
const OBJECT_IN_USE = '55006';

export interface TestDatabase {
  url: string;
  drop: () => Promise<void>;
}

/** Creates a separate database, so test files can run in parallel and never touch real data. */
export async function createTestDatabase({ migrated = true } = {}): Promise<TestDatabase> {
  const name = `pulse_test_${randomUUID().replaceAll('-', '')}`;
  await runOnServer(`create database ${name}`);

  const url = new URL(SERVER_URL);
  url.pathname = `/${name}`;
  if (migrated) await migrate(url.href);

  return { url: url.href, drop: () => dropDatabase(name) };
}

/**
 * `pool.end()` returns before its connections have fully closed. Forcing the drop straight away
 * can kill one of them, which surfaces as an uncaught error and fails a run whose tests all passed.
 * A plain drop waits up to 5 seconds for connections to close, so force only what is left after that.
 */
async function dropDatabase(name: string): Promise<void> {
  try {
    await runOnServer(`drop database ${name}`);
  } catch (error) {
    if (!(error instanceof DatabaseError && error.code === OBJECT_IN_USE)) throw error;
    await runOnServer(`drop database ${name} with (force)`);
  }
}

async function runOnServer(sql: string): Promise<void> {
  const client = new Client({ connectionString: SERVER_URL });
  await client.connect();
  try {
    await client.query(sql);
  } finally {
    await client.end();
  }
}
