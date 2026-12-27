import type { Pool, QueryResultRow } from '@pulse/db';
import { z } from 'zod';
import { HttpError } from './errors.js';

/** Query parameters that every paged list accepts. */
export const pageSchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  /** The ID of the last item on the previous page. */
  cursor: z.uuid().optional(),
});

interface PageOptions {
  table: 'tasks' | 'workflow_runs';
  columns: string;
  /** Column names and the value each must have. Undefined values are ignored. */
  filters: Record<string, unknown>;
  limit: number;
  cursor: string | undefined;
}

/** Reads one page, newest first. The table needs the columns "id" and "created_at". */
export async function readPage<Row extends QueryResultRow & { id: string }>(
  pool: Pool,
  { table, columns, filters, limit, cursor }: PageOptions,
): Promise<{ rows: Row[]; nextCursor: string | null }> {
  const conditions: string[] = [];
  const values: unknown[] = [];
  for (const [column, value] of Object.entries(filters)) {
    if (value === undefined) continue;
    values.push(value);
    conditions.push(`${column} = $${values.length}`);
  }

  if (cursor !== undefined) {
    const { rowCount } = await pool.query(`select 1 from ${table} where id = $1`, [cursor]);
    if (rowCount === 0) throw new HttpError(400, 'invalid_cursor', 'The cursor is not valid');
    values.push(cursor);
    conditions.push(
      `(created_at, id) < (select created_at, id from ${table} where id = $${values.length})`,
    );
  }

  // One extra row shows whether there is another page.
  values.push(limit + 1);
  const { rows } = await pool.query<Row>(
    `select ${columns} from ${table}
     ${conditions.length > 0 ? `where ${conditions.join(' and ')}` : ''}
     order by created_at desc, id desc
     limit $${values.length}`,
    values,
  );

  const page = rows.slice(0, limit);
  return { rows: page, nextCursor: rows.length > limit ? page.at(-1)!.id : null };
}
