import { z } from 'zod';
import { query } from '../../db/pool.js';
import { notFound } from '../../lib/http-error.js';
import { pagedQuery, pageQuerySchema, sqlWhere, updateById } from '../../lib/sql.js';
import { phoneSchema } from '../../lib/validators.js';

export const clientSchema = z.object({
  name: z.string().trim().min(2).max(200),
  edrpou: z
    .string()
    .regex(/^\d{8}(\d{2})?$/, 'EDRPOU must contain 8 or 10 digits')
    .nullish(),
  phone: phoneSchema.nullish(),
  email: z.email().nullish(),
});
export const clientUpdateSchema = clientSchema.partial();
export const clientListSchema = pageQuerySchema;

type ClientInput = z.infer<typeof clientSchema>;

const SELECT = `c.id, c.name, c.edrpou, c.phone, c.email, c.created_at AS "createdAt",
  (SELECT COUNT(*)::int FROM delivery_points p WHERE p.client_id = c.id) AS "pointsCount"`;

export async function listClients(q: z.infer<typeof clientListSchema>) {
  const where = sqlWhere();
  if (q.search) {
    const s = where.param(`%${q.search}%`);
    where.and(`(c.name ILIKE ${s} OR c.edrpou ILIKE ${s})`);
  }
  return pagedQuery({ select: SELECT, from: 'clients c', where, orderBy: 'c.name', page: q.page, pageSize: q.pageSize });
}

export async function getClient(id: number) {
  const [client] = await query(`SELECT ${SELECT} FROM clients c WHERE c.id = $1`, [id]);
  if (!client) throw notFound('Client not found');
  return client;
}

export async function createClient(data: ClientInput) {
  const [{ id }] = await query<{ id: number }>(
    'INSERT INTO clients (name, edrpou, phone, email) VALUES ($1, $2, $3, $4) RETURNING id',
    [data.name, data.edrpou ?? null, data.phone ?? null, data.email ?? null]
  );
  return getClient(id);
}

export async function updateClient(id: number, data: Partial<ClientInput>) {
  await updateById('clients', id, data, { name: 'name', edrpou: 'edrpou', phone: 'phone', email: 'email' });
  return getClient(id);
}

export async function deleteClient(id: number) {
  const rows = await query('DELETE FROM clients WHERE id = $1 RETURNING id', [id]);
  if (rows.length === 0) throw notFound('Client not found');
}
