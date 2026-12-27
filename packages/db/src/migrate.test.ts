import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from 'pg';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { migrate } from './migrate.js';
import { createTestDatabase, type TestDatabase } from './testing.js';

let db: TestDatabase;
let dir: string;

beforeEach(async () => {
  db = await createTestDatabase({ migrated: false });
  dir = await mkdtemp(join(tmpdir(), 'pulse-migrations-'));
});

afterEach(async () => {
  await db.drop();
  await rm(dir, { recursive: true });
});

async function tableExists(name: string): Promise<boolean> {
  const client = new Client({ connectionString: db.url });
  await client.connect();
  try {
    const { rows } = await client.query<{ found: boolean }>(
      'select to_regclass($1) is not null as found',
      [name],
    );
    return rows[0]?.found ?? false;
  } finally {
    await client.end();
  }
}

test('applies migrations in order, once', async () => {
  await writeFile(join(dir, '0002_b.sql'), 'alter table a add column b int;');
  await writeFile(join(dir, '0001_a.sql'), 'create table a (id int);');

  expect(await migrate(db.url, dir)).toEqual(['0001_a.sql', '0002_b.sql']);
  expect(await migrate(db.url, dir)).toEqual([]);
});

test('rolls back a failed migration and can retry it', async () => {
  const file = join(dir, '0001_a.sql');
  await writeFile(file, 'create table a (id int); select broken;');
  await expect(migrate(db.url, dir)).rejects.toThrow('0001_a.sql failed');
  expect(await tableExists('a')).toBe(false);

  await writeFile(file, 'create table a (id int);');
  expect(await migrate(db.url, dir)).toEqual(['0001_a.sql']);
});

test('refuses to continue if an applied migration changed', async () => {
  const file = join(dir, '0001_a.sql');
  await writeFile(file, 'create table a (id int);');
  await migrate(db.url, dir);

  await writeFile(file, 'create table a (id bigint);');
  await expect(migrate(db.url, dir)).rejects.toThrow('changed after it was applied');
});

test('applies each migration once when runs overlap', async () => {
  await writeFile(join(dir, '0001_a.sql'), 'create table a (id int);');
  const results = await Promise.all([migrate(db.url, dir), migrate(db.url, dir)]);
  expect(results.flat()).toEqual(['0001_a.sql']);
});
