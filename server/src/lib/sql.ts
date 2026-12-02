import { z } from 'zod';
import { type Db, pool, query } from '../db/pool.js';
import { badRequest, notFound } from './http-error.js';

/** Collects WHERE conditions together with their positional parameters. */
export function sqlWhere() {
  const params: unknown[] = [];
  const parts: string[] = [];
  return {
    params,
    param(value: unknown) {
      params.push(value);
      return `$${params.length}`;
    },
    and(condition: string) {
      parts.push(condition);
    },
    get sql() {
      return parts.length ? `WHERE ${parts.join(' AND ')}` : '';
    },
  };
}

export type SqlWhere = ReturnType<typeof sqlWhere>;

export const pageQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().min(1).max(100).optional(),
});

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export async function pagedQuery<T extends object>(options: {
  select: string;
  from: string;
  where: SqlWhere;
  orderBy: string;
  page: number;
  pageSize: number;
}): Promise<Page<T>> {
  const { select, from, where, orderBy, page, pageSize } = options;
  const [{ total }] = await query<{ total: number }>(
    `SELECT COUNT(*)::int AS total FROM ${from} ${where.sql}`,
    where.params
  );
  const items = await query<T & object>(
    `SELECT ${select} FROM ${from} ${where.sql} ORDER BY ${orderBy}
     LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
    where.params
  );
  return { items, total, page, pageSize };
}

/**
 * Updates only the provided fields. `columns` maps input keys to column names,
 * so column names never come from user input.
 */
export async function updateById(
  table: string,
  id: number,
  data: Record<string, unknown>,
  columns: Record<string, string>,
  db: Db = pool
) {
  const sets: string[] = [];
  const params: unknown[] = [];
  for (const [key, value] of Object.entries(data)) {
    if (value === undefined || !(key in columns)) continue;
    params.push(value);
    sets.push(`${columns[key]} = $${params.length}`);
  }
  if (sets.length === 0) throw badRequest('Nothing to update');
  params.push(id);
  const rows = await query(`UPDATE ${table} SET ${sets.join(', ')} WHERE id = $${params.length} RETURNING id`, params, db);
  if (rows.length === 0) throw notFound();
}

export const idParam = z.coerce.number().int().positive();
export const parseId = (value: unknown) => idParam.parse(value);
export const dateString = z.iso.date();

/** Today's date in Kyiv as 'YYYY-MM-DD', the calendar the company works by whatever the server's time zone */
export const kyivToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Kyiv' }).format(new Date());
/** SQL for the same date */
export const KYIV_TODAY = `(now() AT TIME ZONE 'Europe/Kyiv')::date`;
