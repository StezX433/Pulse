import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { migrate } from './migrate.js';

const SERVER_URL = process.env.TEST_DATABASE_URL ?? 'postgres://pulse:pulse@127.0.0.1:5432/pulse';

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

  return { url: url.href, drop: () => runOnServer(`drop database ${name} with (force)`) };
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
