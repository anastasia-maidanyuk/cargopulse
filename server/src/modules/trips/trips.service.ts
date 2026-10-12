import { z } from 'zod';
import { type Db, query, withTransaction } from '../../db/pool.js';
import { roundTripKm } from '../../lib/geo.js';
import { badRequest, forbidden, notFound } from '../../lib/http-error.js';
import { dateString, idParam, pagedQuery, pageQuerySchema, sqlWhere } from '../../lib/sql.js';
import type { UserRole } from '../../lib/tokens.js';
import { notifyRoles } from '../notifications/notifications.service.js';
import { setOrdersStatus } from '../orders/order-status.js';
import { depot } from '../routes/routes.service.js';

export const TRIP_STATUSES = ['planned', 'in_progress', 'completed', 'cancelled'] as const;
type TripStatus = (typeof TRIP_STATUSES)[number];

const TRIP_TRANSITIONS: Record<TripStatus, TripStatus[]> = {
  planned: ['in_progress', 'cancelled'],
  in_progress: ['completed'],
  completed: [],
  cancelled: [],
};
const DRIVER_TRIP_TRANSITIONS: Record<TripStatus, TripStatus[]> = {
  planned: ['in_progress'],
  in_progress: ['completed'],
  completed: [],
  cancelled: [],
};

export const generateSchema = z.object({
  date: dateString,
  departureTime: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Time must be in format HH:MM')
    .default('09:00'),
});
export const tripStatusSchema = z.object({ status: z.enum(TRIP_STATUSES) });
export const tripListSchema = pageQuerySchema.extend({
  status: z.enum(TRIP_STATUSES).optional(),
  driverId: idParam.optional(),
  dateFrom: dateString.optional(),
  dateTo: dateString.optional(),
});

type Actor = { id: string; role: UserRole };

const KYIV_DATE = `(t.departure_at AT TIME ZONE 'Europe/Kyiv')::date`;
const SELECT = `t.id, t.status, t.departure_at AS "departureAt", t.distance_km AS "distanceKm",
  t.route_id AS "routeId", r.name AS "routeName",
  t.driver_id AS "driverId", d.first_name || ' ' || d.last_name AS "driverName",
  t.vehicle_id AS "vehicleId", v.model AS "vehicleModel", v.license_plate AS "licensePlate",
  v.capacity_kg AS "capacityKg",
  (SELECT COUNT(*)::int FROM orders o WHERE o.trip_id = t.id) AS "ordersCount",
  (SELECT COALESCE(SUM(o.weight_kg), 0)::float FROM orders o WHERE o.trip_id = t.id) AS "totalWeightKg"`;
const FROM = `trips t
  LEFT JOIN routes r ON r.id = t.route_id
  LEFT JOIN users d ON d.id = t.driver_id
  LEFT JOIN vehicles v ON v.id = t.vehicle_id`;

async function recalcDistance(db: Db, tripId: number) {
  const points = await query<{ latitude: number; longitude: number; position: number }>(
    `SELECT DISTINCT ON (p.id) p.latitude, p.longitude, COALESCE(rp.position, 2147483647) AS position
     FROM orders o
     JOIN delivery_points p ON p.id = o.point_id
     LEFT JOIN route_points rp ON rp.point_id = p.id
     WHERE o.trip_id = $1 AND o.status <> 'cancelled'
     ORDER BY p.id`,
    [tripId],
    db
  );
  points.sort((a, b) => a.position - b.position);
  const distanceKm = roundTripKm(depot, points);
  await query('UPDATE trips SET distance_km = $2 WHERE id = $1', [tripId, distanceKm], db);
  return distanceKm;
}

/**
 * Groups new orders for the date by regular routes and creates (or extends) one planned trip per route.
 */
export async function generateTrips(actor: Actor, input: z.infer<typeof generateSchema>) {
  return withTransaction(async (db) => {
    const candidates = await query<{ orderId: number; routeId: number; routeName: string; driverId: string | null; vehicleId: string | null }>(
      `SELECT o.id AS "orderId", r.id AS "routeId", r.name AS "routeName",
              r.driver_id AS "driverId", r.vehicle_id AS "vehicleId"
       FROM orders o
       JOIN route_points rp ON rp.point_id = o.point_id
       JOIN routes r ON r.id = rp.route_id
       WHERE o.status = 'new' AND o.trip_id IS NULL AND o.planned_date = $1
       ORDER BY r.id, rp.position
       FOR UPDATE OF o`,
      [input.date],
      db
    );
    const [{ unassigned }] = await query<{ unassigned: number }>(
      `SELECT COUNT(*)::int AS unassigned FROM orders o
       WHERE o.status = 'new' AND o.trip_id IS NULL AND o.planned_date = $1
         AND NOT EXISTS (SELECT 1 FROM route_points rp WHERE rp.point_id = o.point_id)`,
      [input.date],
      db
    );

    const byRoute = new Map<number, typeof candidates>();
    for (const row of candidates) byRoute.set(row.routeId, [...(byRoute.get(row.routeId) ?? []), row]);

    const trips = [];
    const skippedRoutes: string[] = [];
    for (const [routeId, rows] of byRoute) {
      const { routeName, driverId, vehicleId } = rows[0];
      if (!driverId || !vehicleId) {
        skippedRoutes.push(routeName);
        continue;
      }

      let [trip] = await query<{ id: number }>(
        `SELECT t.id FROM trips t WHERE t.route_id = $1 AND t.status = 'planned' AND ${KYIV_DATE} = $2`,
        [routeId, input.date],
        db
      );
      const created = !trip;
      if (!trip) {
        [trip] = await query<{ id: number }>(
          `INSERT INTO trips (route_id, driver_id, vehicle_id, departure_at)
           VALUES ($1, $2, $3, ($4::date + $5::time) AT TIME ZONE 'Europe/Kyiv') RETURNING id`,
          [routeId, driverId, vehicleId, input.date, input.departureTime],
          db
        );
      }

      const orderIds = rows.map((r) => r.orderId);
      await query('UPDATE orders SET trip_id = $1 WHERE id = ANY($2::bigint[])', [trip.id, orderIds], db);
      await setOrdersStatus(db, orderIds, 'planned', actor.id);
      const distanceKm = await recalcDistance(db, trip.id);

      const [load] = await query<{ weight: number; capacity: number }>(
        `SELECT COALESCE(SUM(o.weight_kg), 0)::float AS weight, v.capacity_kg AS capacity
         FROM trips t JOIN vehicles v ON v.id = t.vehicle_id LEFT JOIN orders o ON o.trip_id = t.id
         WHERE t.id = $1 GROUP BY v.capacity_kg`,
        [trip.id],
        db
      );
      trips.push({
        tripId: trip.id,
        routeName,
        created,
        ordersAdded: orderIds.length,
        distanceKm,
        totalWeightKg: load.weight,
        overloaded: load.weight > load.capacity,
      });
    }

    return { date: input.date, trips, skippedRoutes, unassignedOrders: unassigned };
  });
}

export async function listTrips(actor: Actor, q: z.infer<typeof tripListSchema>) {
  const where = sqlWhere();
  if (actor.role === 'driver') where.and(`t.driver_id = ${where.param(actor.id)}`);
  else if (q.driverId) where.and(`t.driver_id = ${where.param(q.driverId)}`);
  if (q.status) where.and(`t.status = ${where.param(q.status)}`);
  if (q.dateFrom) where.and(`${KYIV_DATE} >= ${where.param(q.dateFrom)}`);
  if (q.dateTo) where.and(`${KYIV_DATE} <= ${where.param(q.dateTo)}`);
  if (q.search) {
    const s = where.param(`%${q.search}%`);
    where.and(`(r.name ILIKE ${s} OR d.last_name ILIKE ${s} OR v.license_plate ILIKE ${s})`);
  }
  return pagedQuery({ select: SELECT, from: FROM, where, orderBy: 't.departure_at DESC, t.id DESC', page: q.page, pageSize: q.pageSize });
}

async function findTrip(id: number, db?: Db) {
  const [trip] = await query<{ status: TripStatus; driverId: string | null; vehicleId: string | null; distanceKm: number | null }>(
    `SELECT ${SELECT} FROM ${FROM} WHERE t.id = $1`,
    [id],
    db
  );
  if (!trip) throw notFound('Trip not found');
  return trip;
}

export async function getTrip(actor: Actor, id: number) {
  const trip = await findTrip(id);
  if (actor.role === 'driver' && trip.driverId !== actor.id) throw forbidden();
  const orders = await query(
    `SELECT o.id, o.number, o.status, o.weight_kg AS "weightKg", o.volume_m3 AS "volumeM3", o.places,
            o.comment, c.name AS "clientName", p.name AS "pointName", p.city, p.address,
            p.latitude, p.longitude, rp.position,
            lp.id AS "proofId", lp.status AS "proofStatus"
     FROM orders o
     JOIN clients c ON c.id = o.client_id
     JOIN delivery_points p ON p.id = o.point_id
     LEFT JOIN route_points rp ON rp.point_id = p.id
     LEFT JOIN LATERAL (
       SELECT dp.id, dp.status FROM delivery_proofs dp WHERE dp.order_id = o.id ORDER BY dp.created_at DESC LIMIT 1
     ) lp ON true
     WHERE o.trip_id = $1
     ORDER BY rp.position NULLS LAST, o.id`,
    [id]
  );
  return { ...trip, depot, orders };
}

export async function changeTripStatus(actor: Actor, id: number, to: TripStatus) {
  await withTransaction(async (db) => {
    await query('SELECT 1 FROM trips WHERE id = $1 FOR UPDATE', [id], db);
    const trip = await findTrip(id, db);
    if (actor.role === 'driver') {
      if (trip.driverId !== actor.id) throw forbidden();
      if (!DRIVER_TRIP_TRANSITIONS[trip.status].includes(to)) throw badRequest(`Trip status can't be changed from ${trip.status} to ${to}`);
    } else if (!TRIP_TRANSITIONS[trip.status].includes(to)) {
      throw badRequest(`Trip status can't be changed from ${trip.status} to ${to}`);
    }

    const orderIds = async (status: string) =>
      (await query<{ id: number }>('SELECT id FROM orders WHERE trip_id = $1 AND status = $2', [id, status], db)).map((o) => o.id);

    if (to === 'in_progress') {
      await setOrdersStatus(db, await orderIds('planned'), 'in_transit', actor.id);
      await query(`UPDATE vehicles SET status = 'on_trip' WHERE id = $1`, [trip.vehicleId], db);
    }
    if (to === 'cancelled') {
      // Orders return to the pool and can be planned again
      await setOrdersStatus(db, await orderIds('planned'), 'new', actor.id, { clearTrip: true });
    }
    if (to === 'completed') {
      // Whatever wasn't delivered by the end of the trip is considered delayed
      await setOrdersStatus(db, await orderIds('in_transit'), 'delayed', actor.id);
      await query(
        `UPDATE vehicles SET status = 'available', mileage_km = mileage_km + ROUND($2::numeric)::int WHERE id = $1`,
        [trip.vehicleId, trip.distanceKm ?? 0],
        db
      );
    }
    await query('UPDATE trips SET status = $2 WHERE id = $1', [id, to], db);
  });
  if (actor.role === 'driver' && (to === 'in_progress' || to === 'completed')) {
    await notifyRoles(['admin', 'manager'], {
      type: 'trip_status',
      title: to === 'in_progress' ? `Рейс №${id} розпочато` : `Рейс №${id} завершено`,
      link: `/trips/${id}`,
    });
  }
  return getTrip(actor, id);
}
