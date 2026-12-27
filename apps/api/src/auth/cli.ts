import { createPool } from '@pulse/db';
import { z } from 'zod';
import { loadConfig } from '../config.js';
import { createApiKey, revokeApiKey } from './keys.js';

const [command, argument] = process.argv.slice(2);
const pool = createPool(loadConfig(process.env).DATABASE_URL, console.error);

try {
  if (command === 'create' && argument) {
    const { id, key } = await createApiKey(pool, argument);
    console.log(`ID:  ${id}\nKey: ${key}\n\nSave the key now. It cannot be shown again.`);
  } else if (command === 'revoke' && z.uuid().safeParse(argument).success) {
    const revoked = await revokeApiKey(pool, argument!);
    console.log(revoked ? 'Key revoked.' : 'No active key has this ID.');
    if (!revoked) process.exitCode = 1;
  } else {
    console.error('Usage: npm run keys -- create <name>\n       npm run keys -- revoke <id>');
    process.exitCode = 1;
  }
} finally {
  await pool.end();
}
