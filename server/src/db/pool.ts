import pg from 'pg';
import { env } from '../config/env.js';

// numeric -> number, date -> 'YYYY-MM-DD' string (no timezone shift)
pg.types.setTypeParser(pg.types.builtins.NUMERIC, (value) => Number(value));
pg.types.setTypeParser(pg.types.builtins.DATE, (value) => value);

export const pool = new pg.Pool({ connectionString: env.DATABASE_URL });

export type Db = Pick<pg.PoolClient, 'query'>;

export async function query<T extends pg.QueryResultRow>(text: string, params: unknown[] = [], db: Db = pool) {
  const result = await db.query<T>(text, params);
  return result.rows;
}

export async function withTransaction<T>(fn: (client: pg.PoolClient) => Promise<T>) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
