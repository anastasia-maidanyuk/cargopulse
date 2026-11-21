import { z } from 'zod';
import { query } from '../../db/pool.js';
import { notFound } from '../../lib/http-error.js';
import { idParam, pagedQuery, pageQuerySchema, sqlWhere, updateById } from '../../lib/sql.js';
import { recalcRoutesWithPoint } from '../routes/routes.service.js';

export const pointSchema = z.object({
  clientId: idParam,
  name: z.string().trim().min(2).max(200),
  city: z.string().trim().min(2).max(100),
  address: z.string().trim().min(3).max(255),
  latitude: z.coerce.number().min(-90).max(90),
  longitude: z.coerce.number().min(-180).max(180),
});
export const pointUpdateSchema = pointSchema.partial();
export const pointListSchema = pageQuerySchema.extend({
  clientId: idParam.optional(),
  routeId: idParam.optional(),
  unassigned: z.stringbool().optional(),
});

type PointInput = z.infer<typeof pointSchema>;

const SELECT = `p.id, p.client_id AS "clientId", c.name AS "clientName", p.name, p.city, p.address,
  p.latitude, p.longitude, rp.route_id AS "routeId", r.name AS "routeName", rp.position,
  p.created_at AS "createdAt"`;
const FROM = `delivery_points p
  JOIN clients c ON c.id = p.client_id
  LEFT JOIN route_points rp ON rp.point_id = p.id
  LEFT JOIN routes r ON r.id = rp.route_id`;

export async function listPoints(q: z.infer<typeof pointListSchema>) {
  const where = sqlWhere();
  if (q.clientId) where.and(`p.client_id = ${where.param(q.clientId)}`);
  if (q.routeId) where.and(`rp.route_id = ${where.param(q.routeId)}`);
  if (q.unassigned) where.and('rp.route_id IS NULL');
  if (q.search) {
    const s = where.param(`%${q.search}%`);
    where.and(`(p.name ILIKE ${s} OR p.city ILIKE ${s} OR p.address ILIKE ${s} OR c.name ILIKE ${s})`);
  }
  return pagedQuery({ select: SELECT, from: FROM, where, orderBy: 'p.city, p.name', page: q.page, pageSize: q.pageSize });
}

export async function getPoint(id: number) {
  const [point] = await query(`SELECT ${SELECT} FROM ${FROM} WHERE p.id = $1`, [id]);
  if (!point) throw notFound('Delivery point not found');
  return point;
}

export async function createPoint(data: PointInput) {
  const [{ id }] = await query<{ id: number }>(
    `INSERT INTO delivery_points (client_id, name, city, address, latitude, longitude)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [data.clientId, data.name, data.city, data.address, data.latitude, data.longitude]
  );
  return getPoint(id);
}

export async function updatePoint(id: number, data: Partial<PointInput>) {
  await updateById('delivery_points', id, data, {
    clientId: 'client_id',
    name: 'name',
    city: 'city',
    address: 'address',
    latitude: 'latitude',
    longitude: 'longitude',
  });
  if (data.latitude !== undefined || data.longitude !== undefined) await recalcRoutesWithPoint(id);
  return getPoint(id);
}

export async function deletePoint(id: number) {
  const rows = await query('DELETE FROM delivery_points WHERE id = $1 RETURNING id', [id]);
  if (rows.length === 0) throw notFound('Delivery point not found');
}
