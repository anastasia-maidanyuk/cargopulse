import { z } from 'zod';
import { env } from '../../config/env.js';
import { type Db, query, withTransaction } from '../../db/pool.js';
import { roundTripKm } from '../../lib/geo.js';
import { badRequest, conflict, notFound } from '../../lib/http-error.js';
import { idParam, pagedQuery, pageQuerySchema, sqlWhere } from '../../lib/sql.js';

export const routeSchema = z.object({
  name: z.string().trim().min(2).max(100),
  driverId: idParam.nullish(),
  vehicleId: idParam.nullish(),
  pointIds: z
    .array(idParam)
    .min(1, 'Route must contain at least one point')
    .refine((ids) => new Set(ids).size === ids.length, 'Points must not repeat'),
});
export const routeUpdateSchema = routeSchema.partial();
export const routeListSchema = pageQuerySchema;

type RouteInput = z.infer<typeof routeSchema>;

export const depot = { latitude: env.DEPOT_LAT, longitude: env.DEPOT_LNG };

const SELECT = `r.id, r.name, r.driver_id AS "driverId",
  d.first_name || ' ' || d.last_name AS "driverName",
  r.vehicle_id AS "vehicleId", v.model AS "vehicleModel", v.license_plate AS "licensePlate",
  r.created_at AS "createdAt",
  (SELECT COUNT(*)::int FROM route_points rp WHERE rp.route_id = r.id) AS "pointsCount"`;
const FROM = `routes r
  LEFT JOIN users d ON d.id = r.driver_id
  LEFT JOIN vehicles v ON v.id = r.vehicle_id`;

async function routePoints(routeId: number | string, db?: Db) {
  return query<{ latitude: number; longitude: number }>(
    `SELECT rp.position, p.id, p.name, p.city, p.address, p.latitude, p.longitude, c.name AS "clientName"
     FROM route_points rp
     JOIN delivery_points p ON p.id = rp.point_id
     JOIN clients c ON c.id = p.client_id
     WHERE rp.route_id = $1 ORDER BY rp.position`,
    [routeId],
    db
  );
}

export async function listRoutes(q: z.infer<typeof routeListSchema>) {
  const where = sqlWhere();
  if (q.search) {
    const s = where.param(`%${q.search}%`);
    where.and(`(r.name ILIKE ${s} OR d.last_name ILIKE ${s} OR v.license_plate ILIKE ${s})`);
  }
  const page = await pagedQuery<{ id: string }>({ select: SELECT, from: FROM, where, orderBy: 'r.name', page: q.page, pageSize: q.pageSize });
  const items = await Promise.all(
    page.items.map(async (route) => ({ ...route, distanceKm: roundTripKm(depot, await routePoints(route.id)) }))
  );
  return { ...page, items };
}

export async function getRoute(id: number) {
  const [route] = await query(`SELECT ${SELECT} FROM ${FROM} WHERE r.id = $1`, [id]);
  if (!route) throw notFound('Route not found');
  const points = await routePoints(id);
  return { ...route, distanceKm: roundTripKm(depot, points), points };
}

async function assertRefs(db: Db, routeId: number | null, data: Partial<RouteInput>) {
  if (data.driverId) {
    const [driver] = await query('SELECT 1 FROM users WHERE id = $1 AND role = $2 AND is_active', [data.driverId, 'driver'], db);
    if (!driver) throw badRequest('Driver not found');
    const [busy] = await query<{ name: string }>(
      'SELECT name FROM routes WHERE driver_id = $1 AND id IS DISTINCT FROM $2',
      [data.driverId, routeId],
      db
    );
    if (busy) throw conflict(`Driver is already assigned to route "${busy.name}"`);
  }
  if (data.vehicleId) {
    const [vehicle] = await query('SELECT 1 FROM vehicles WHERE id = $1', [data.vehicleId], db);
    if (!vehicle) throw badRequest('Vehicle not found');
    const [busy] = await query<{ name: string }>(
      'SELECT name FROM routes WHERE vehicle_id = $1 AND id IS DISTINCT FROM $2',
      [data.vehicleId, routeId],
      db
    );
    if (busy) throw conflict(`Vehicle is already assigned to route "${busy.name}"`);
  }
  if (data.pointIds) {
    const found = await query('SELECT id FROM delivery_points WHERE id = ANY($1::bigint[])', [data.pointIds], db);
    if (found.length !== data.pointIds.length) throw badRequest('Some delivery points were not found');
    const taken = await query<{ name: string }>(
      `SELECT p.name FROM route_points rp JOIN delivery_points p ON p.id = rp.point_id
       WHERE rp.point_id = ANY($1::bigint[]) AND rp.route_id IS DISTINCT FROM $2`,
      [data.pointIds, routeId],
      db
    );
    if (taken.length) throw conflict(`Points already belong to other routes: ${taken.map((t) => t.name).join(', ')}`);
  }
}

async function replacePoints(db: Db, routeId: number, pointIds: number[]) {
  await query('DELETE FROM route_points WHERE route_id = $1', [routeId], db);
  await query(
    `INSERT INTO route_points (route_id, point_id, position)
     SELECT $1, point_id, ordinality FROM unnest($2::bigint[]) WITH ORDINALITY AS t(point_id, ordinality)`,
    [routeId, pointIds],
    db
  );
}

export async function createRoute(data: RouteInput) {
  const id = await withTransaction(async (db) => {
    await assertRefs(db, null, data);
    const [{ id }] = await query<{ id: number }>(
      'INSERT INTO routes (name, driver_id, vehicle_id) VALUES ($1, $2, $3) RETURNING id',
      [data.name, data.driverId ?? null, data.vehicleId ?? null],
      db
    );
    await replacePoints(db, id, data.pointIds);
    return id;
  });
  return getRoute(id);
}

export async function updateRoute(id: number, data: Partial<RouteInput>) {
  await withTransaction(async (db) => {
    const [exists] = await query('SELECT 1 FROM routes WHERE id = $1 FOR UPDATE', [id], db);
    if (!exists) throw notFound('Route not found');
    await assertRefs(db, id, data);
    await query(
      `UPDATE routes SET
         name = COALESCE($2, name),
         driver_id = CASE WHEN $3 THEN $4::bigint ELSE driver_id END,
         vehicle_id = CASE WHEN $5 THEN $6::bigint ELSE vehicle_id END
       WHERE id = $1`,
      [id, data.name ?? null, data.driverId !== undefined, data.driverId ?? null, data.vehicleId !== undefined, data.vehicleId ?? null],
      db
    );
    if (data.pointIds) await replacePoints(db, id, data.pointIds);
  });
  return getRoute(id);
}

export async function deleteRoute(id: number) {
  const rows = await query('DELETE FROM routes WHERE id = $1 RETURNING id', [id]);
  if (rows.length === 0) throw notFound('Route not found');
}
