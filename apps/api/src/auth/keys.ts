import type { Pool } from '@pulse/db';
import { createHash, randomBytes } from 'node:crypto';

/** The returned key cannot be recovered later. */
export async function createApiKey(pool: Pool, name: string): Promise<{ id: string; key: string }> {
  const key = `pulse_${randomBytes(32).toString('base64url')}`;
  const { rows } = await pool.query<{ id: string }>(
    'insert into api_keys (name, key_hash) values ($1, $2) returning id',
    [name, hash(key)],
  );
  return { id: rows[0]!.id, key };
}

/** Returns false if there is no active key with this ID. */
export async function revokeApiKey(pool: Pool, id: string): Promise<boolean> {
  const { rowCount } = await pool.query(
    'update api_keys set revoked_at = now() where id = $1 and revoked_at is null',
    [id],
  );
  return rowCount === 1;
}

export async function isActiveApiKey(pool: Pool, key: string): Promise<boolean> {
  const { rowCount } = await pool.query(
    'select 1 from api_keys where key_hash = $1 and revoked_at is null',
    [hash(key)],
  );
  return rowCount === 1;
}

function hash(key: string): Buffer {
  return createHash('sha256').update(key).digest();
}
