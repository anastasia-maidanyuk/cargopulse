import { z } from 'zod';
import { env } from '../../config/env.js';
import { type Db, pool, query, withTransaction } from '../../db/pool.js';
import { badRequest, conflict, notFound } from '../../lib/http-error.js';
import { compareMethods, tourCost } from '../../lib/route-optimizer.js';
import { distanceMatrix, planRoundTrip, type StoredLeg } from '../../lib/routing.js';

/** One OSRM table request covers the depot and up to this many points */
const MAX_OPTIMIZED_POINTS = 50;
import { idParam, KYIV_TODAY, pagedQuery, pageQuerySchema, sqlWhere } from '../../lib/sql.js';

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
  r.distance_km AS "distanceKm", r.duration_min AS "durationMin",
  r.straight_distance_km AS "straightDistanceKm", r.distance_source AS "distanceSource",
  (SELECT COUNT(*)::int FROM route_points rp WHERE rp.route_id = r.id) AS "pointsCount"`;
const FROM = `routes r
  LEFT JOIN users d ON d.id = r.driver_id
  LEFT JOIN vehicles v ON v.id = r.vehicle_id`;

async function routePoints(routeId: number | string, db?: Db) {
  return query<{ id: string; latitude: number; longitude: number }>(
    `SELECT rp.position, p.id, p.name, p.city, p.address, p.latitude, p.longitude, c.name AS "clientName"
     FROM route_points rp
     JOIN delivery_points p ON p.id = rp.point_id
     JOIN clients c ON c.id = p.client_id
     WHERE rp.route_id = $1 ORDER BY rp.position`,
    [routeId],
    db
  );
}

/** Recalculates road distance and driving time of the route and stores them with the legs between points. */
export async function recalcRoute(db: Db, routeId: number | string) {
  const points = await routePoints(routeId, db);
  const plan = await planRoundTrip(depot, points);
  const legs: StoredLeg[] = plan.legs.map((leg, i) => ({ pointId: points[i] ? String(points[i].id) : null, ...leg }));
  await query(
    `UPDATE routes SET distance_km = $2, duration_min = $3, straight_distance_km = $4, distance_source = $5, route_legs = $6
     WHERE id = $1`,
    [routeId, plan.distanceKm, plan.durationMin, plan.straightKm, plan.source, JSON.stringify(legs)],
    db
  );
}

/** Routes created before road distances were stored get them on first access. */
async function fillMissingDistances() {
  const missing = await query<{ id: string }>('SELECT id FROM routes WHERE distance_km IS NULL');
  for (const r of missing) await recalcRoute(pool, r.id);
}

export async function listRoutes(q: z.infer<typeof routeListSchema>) {
  const where = sqlWhere();
  if (q.search) {
    const s = where.param(`%${q.search}%`);
    where.and(`(r.name ILIKE ${s} OR d.last_name ILIKE ${s} OR v.license_plate ILIKE ${s})`);
  }
  await fillMissingDistances();
  return pagedQuery({ select: SELECT, from: FROM, where, orderBy: 'r.name', page: q.page, pageSize: q.pageSize });
}

export async function getRoute(id: number) {
  await fillMissingDistances();
  const [route] = await query<{ legs: StoredLeg[] | null }>(`SELECT ${SELECT}, r.route_legs AS "legs" FROM ${FROM} WHERE r.id = $1`, [id]);
  if (!route) throw notFound('Route not found');
  const { legs, ...rest } = route;
  const points = await routePoints(id);
  // Each point gets the leg that leads to it from the previous stop (or from the depot)
  return {
    ...rest,
    returnLeg: legs?.find((l) => l.pointId === null) ?? null,
    points: points.map((p) => {
      const leg = legs?.find((l) => l.pointId === String(p.id));
      return { ...p, legDistanceKm: leg?.distanceKm ?? null, legDurationMin: leg?.durationMin ?? null };
    }),
  };
}

export const optimizeSchema = z.object({
  pointIds: z
    .array(idParam)
    .min(1, 'Route must contain at least one point')
    .max(MAX_OPTIMIZED_POINTS, `At most ${MAX_OPTIMIZED_POINTS} points can be optimized at once`)
    .refine((ids) => new Set(ids).size === ids.length, 'Points must not repeat'),
});

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Compares the given order of points with nearest neighbour, 2-opt and (for small routes) the exact optimum
 * on one matrix of road distances, and returns the shortest order.
 */
export async function optimizeOrder(pointIds: number[]) {
  const rows = await query<{ id: string; name: string; latitude: number; longitude: number }>(
    'SELECT id, name, latitude, longitude FROM delivery_points WHERE id = ANY($1::bigint[])',
    [pointIds]
  );
  if (rows.length !== pointIds.length) throw badRequest('Some delivery points were not found');
  const points = pointIds.map((id) => rows.find((r) => String(r.id) === String(id))!);

  const matrix = await distanceMatrix([depot, ...points]);
  const toIds = (order: number[]) => order.map((i) => String(points[i - 1].id));
  const results = compareMethods(matrix.distanceKm, points.map((_, i) => i + 1)).map((r) => ({
    method: r.method,
    pointIds: toIds(r.order),
    distanceKm: round2(r.cost),
    durationMin: Math.round(tourCost(matrix.durationMin, r.order)),
    timeMs: Math.round(r.timeMs * 1000) / 1000,
  }));

  const current = results[0];
  const best = results.slice(1).reduce((a, b) => (b.distanceKm < a.distanceKm ? b : a));
  const improves = best.distanceKm < current.distanceKm - 0.005;
  return {
    source: matrix.source,
    pointsCount: points.length,
    results,
    best: {
      method: improves ? best.method : current.method,
      pointIds: improves ? best.pointIds : current.pointIds,
      distanceKm: improves ? best.distanceKm : current.distanceKm,
      durationMin: improves ? best.durationMin : current.durationMin,
      savingKm: improves ? round2(current.distanceKm - best.distanceKm) : 0,
      savingPercent: improves && current.distanceKm > 0 ? round2(((current.distanceKm - best.distanceKm) / current.distanceKm) * 100) : 0,
    },
  };
}

/** A point moved to other coordinates: the route it belongs to is recalculated. */
export async function recalcRoutesWithPoint(pointId: number) {
  const routes = await query<{ route_id: string }>('SELECT route_id FROM route_points WHERE point_id = $1', [pointId]);
  for (const r of routes) await recalcRoute(pool, r.route_id);
}

async function assertRefs(db: Db, routeId: number | null, data: Partial<RouteInput>) {
  if (data.driverId) {
    const [driver] = await query<{ licenseValid: boolean }>(
      `SELECT dp.license_expiry >= ${KYIV_TODAY} AS "licenseValid"
       FROM users u JOIN driver_profiles dp ON dp.user_id = u.id
       WHERE u.id = $1 AND u.role = 'driver' AND u.is_active`,
      [data.driverId],
      db
    );
    if (!driver) throw badRequest('Driver not found');
    if (!driver.licenseValid) throw badRequest('Driver license has expired');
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
    await recalcRoute(db, id);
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
    if (data.pointIds) {
      await replacePoints(db, id, data.pointIds);
      await recalcRoute(db, id);
    }
  });
  return getRoute(id);
}

export async function deleteRoute(id: number) {
  const rows = await query('DELETE FROM routes WHERE id = $1 RETURNING id', [id]);
  if (rows.length === 0) throw notFound('Route not found');
}
