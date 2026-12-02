import { z } from 'zod';
import { type Db, pool, query, withTransaction } from '../../db/pool.js';
import { env } from '../../config/env.js';
import { arrivalTimes, planRoundTrip, type StoredLeg } from '../../lib/routing.js';
import { badRequest, forbidden, notFound } from '../../lib/http-error.js';
import { dateString, idParam, KYIV_TODAY, pagedQuery, pageQuerySchema, sqlWhere } from '../../lib/sql.js';
import type { UserRole } from '../../lib/tokens.js';
import { generateForTrip } from '../documents/documents.service.js';
import { notifyRoles, notifyUsers } from '../notifications/notifications.service.js';
import { setOrdersStatus } from '../orders/order-status.js';
import { depot } from '../routes/routes.service.js';
import { activeRegions, alertMinutes } from '../alerts/alerts.service.js';
import { hourPeriods, kyivDayHour, outageHours } from '../outages/outages.service.js';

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
  t.duration_min AS "durationMin", t.straight_distance_km AS "straightDistanceKm",
  COALESCE(t.distance_source, 'haversine') AS "distanceSource",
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
  const points = await query<{ id: string; latitude: number; longitude: number; position: number }>(
    `SELECT DISTINCT ON (p.id) p.id, p.latitude, p.longitude, COALESCE(rp.position, 2147483647) AS position
     FROM orders o
     JOIN delivery_points p ON p.id = o.point_id
     LEFT JOIN route_points rp ON rp.point_id = p.id
     WHERE o.trip_id = $1 AND o.status <> 'cancelled'
     ORDER BY p.id`,
    [tripId],
    db
  );
  points.sort((a, b) => a.position - b.position);
  const plan = await planRoundTrip(depot, points);
  const legs: StoredLeg[] = plan.legs.map((leg, i) => ({ pointId: points[i] ? String(points[i].id) : null, ...leg }));
  await query(
    `UPDATE trips SET distance_km = $2, duration_min = $3, straight_distance_km = $4, distance_source = $5, route_legs = $6
     WHERE id = $1`,
    [tripId, plan.distanceKm, plan.durationMin, plan.straightKm, plan.source, JSON.stringify(legs)],
    db
  );
  return plan.distanceKm;
}

/**
 * Groups new orders for the date by regular routes, creates (or extends) one planned trip per route,
 * then generates waybills and trip sheets and tells drivers about their trips.
 */
export async function generateTrips(actor: Actor, input: z.infer<typeof generateSchema>) {
  const result = await planTrips(actor, input);
  const trips = [];
  for (const trip of result.trips) {
    // PDF generation runs after the commit: a failed document must not undo the planning
    let documentsGenerated = true;
    try {
      await generateForTrip(actor, trip.tripId);
    } catch (error) {
      console.error(`Documents for trip ${trip.tripId} were not generated`, error);
      documentsGenerated = false;
    }
    trips.push({ ...trip, documentsGenerated });
    if (trip.driverId) {
      await notifyUsers([trip.driverId], {
        type: 'trip_assigned',
        title: trip.created ? `Новий рейс №${trip.tripId} на ${input.date}` : `До рейсу №${trip.tripId} додано замовлення`,
        body: `${trip.routeName}: замовлень додано ${trip.ordersAdded}`,
        link: `/trips/${trip.tripId}`,
        params: { tripId: trip.tripId, date: input.date, routeName: trip.routeName, ordersAdded: trip.ordersAdded, created: trip.created },
      });
    }
  }
  return { ...result, trips: trips.map(({ driverId: _d, ...t }) => t) };
}

async function planTrips(actor: Actor, input: z.infer<typeof generateSchema>) {
  return withTransaction(async (db) => {
    const candidates = await query<{
      orderId: number;
      routeId: number;
      routeName: string;
      driverId: string | null;
      vehicleId: string | null;
      driverReady: boolean;
    }>(
      // A driver can take the trip only while active and with a licence valid on the day of the trip
      `SELECT o.id AS "orderId", r.id AS "routeId", r.name AS "routeName",
              r.driver_id AS "driverId", r.vehicle_id AS "vehicleId",
              COALESCE(d.is_active AND dp.license_expiry >= $1, false) AS "driverReady"
       FROM orders o
       JOIN route_points rp ON rp.point_id = o.point_id
       JOIN routes r ON r.id = rp.route_id
       LEFT JOIN users d ON d.id = r.driver_id
       LEFT JOIN driver_profiles dp ON dp.user_id = r.driver_id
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
    // Routes whose driver has an expired licence or a deactivated account: their orders wait for another driver
    const driverUnavailableRoutes: string[] = [];
    for (const [routeId, rows] of byRoute) {
      const { routeName, driverId, vehicleId, driverReady } = rows[0];
      if (!driverId || !vehicleId) {
        skippedRoutes.push(routeName);
        continue;
      }
      if (!driverReady) {
        driverUnavailableRoutes.push(routeName);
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
        driverId,
        routeName,
        created,
        ordersAdded: orderIds.length,
        distanceKm,
        totalWeightKg: load.weight,
        overloaded: load.weight > load.capacity,
      });
    }

    return { date: input.date, trips, skippedRoutes, driverUnavailableRoutes, unassignedOrders: unassigned };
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
  const [trip] = await query<{ id: string; routeName: string | null; status: TripStatus; departureAt: string; driverId: string | null; vehicleId: string | null; distanceKm: number | null }>(
    `SELECT ${SELECT} FROM ${FROM} WHERE t.id = $1`,
    [id],
    db
  );
  if (!trip) throw notFound('Trip not found');
  return trip;
}

interface TripStopRow {
  id: string;
  number: string;
  status: string;
  weightKg: number;
  volumeM3: number;
  places: number;
  comment: string | null;
  clientName: string;
  pointId: string;
  pointName: string;
  city: string;
  address: string;
  region: string | null;
  outageGroup: string | null;
  latitude: number;
  longitude: number;
  position: number | null;
  proofId: string | null;
  proofStatus: string | null;
}

export async function getTrip(actor: Actor, id: number) {
  let trip = await findTrip(id);
  if (actor.role === 'driver' && trip.driverId !== actor.id) throw forbidden();
  // Trips planned before road distances were stored get them on first view; finished trips keep their
  // distance because it was already added to the vehicle mileage
  const [stored] = await query<{ source: string | null }>('SELECT distance_source AS source FROM trips WHERE id = $1', [id]);
  if (!stored.source && (trip.status === 'planned' || trip.status === 'in_progress')) {
    await recalcDistance(pool, id);
    trip = await findTrip(id);
  }
  const orders = await query<TripStopRow>(
    `SELECT o.id, o.number, o.status, o.weight_kg AS "weightKg", o.volume_m3 AS "volumeM3", o.places,
            o.comment, c.name AS "clientName", p.id AS "pointId", p.name AS "pointName", p.city, p.address,
            p.region, p.outage_group AS "outageGroup", p.latitude, p.longitude, rp.position,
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
  const [{ legs }] = await query<{ legs: StoredLeg[] | null }>('SELECT route_legs AS legs FROM trips WHERE id = $1', [id]);
  const [times] = await query<{ startedAt: string | null; finishedAt: string | null }>(
    'SELECT started_at AS "startedAt", finished_at AS "finishedAt" FROM trips WHERE id = $1',
    [id]
  );
  const timed = withArrivalTimes(trip.departureAt, legs, orders);
  return {
    ...trip,
    ...times,
    depot,
    ...timed,
    orders: await withRisks(timed.orders, trip.departureAt),
    alertMinutes: await alertMinutes(id),
  };
}

/**
 * Marks stops in a region under air-raid alert right now and stops where the power is scheduled to be off
 * at the planned arrival (the warehouse may not unload, the terminal and the lift may not work).
 */
async function withRisks<T extends { region: string | null; outageGroup: string | null; plannedArrivalAt: string | null }>(
  orders: T[],
  departureAt: string
) {
  const alerts = await activeRegions();
  const days = new Map<string, Map<string, number[]>>();
  return Promise.all(
    orders.map(async (o) => {
      const { day, hour } = kyivDayHour(o.plannedArrivalAt ?? departureAt);
      if (!days.has(day)) days.set(day, await outageHours(day));
      const hours = (o.outageGroup && days.get(day)!.get(o.outageGroup)) || [];
      return {
        ...o,
        alertActive: o.region != null && alerts.has(o.region),
        outagePeriods: hourPeriods(hours),
        outageAtArrival: o.plannedArrivalAt != null && hours.includes(hour),
      };
    })
  );
}

/** Adds the leg to each stop and the planned arrival; orders to the same point share the stop. */
function withArrivalTimes<T extends { pointId: string }>(departureAt: string, legs: StoredLeg[] | null, orders: T[]) {
  const { byPoint, returnAt } = arrivalTimes(departureAt, legs, env.SERVICE_MINUTES_PER_STOP);
  return {
    orders: orders.map((o) => {
      const leg = legs?.find((l) => l.pointId === String(o.pointId));
      return {
        ...o,
        legDistanceKm: leg?.distanceKm ?? null,
        legDurationMin: leg?.durationMin ?? null,
        plannedArrivalAt: byPoint.get(String(o.pointId))?.toISOString() ?? null,
      };
    }),
    plannedReturnAt: returnAt?.toISOString() ?? null,
  };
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
      // The trip may have been planned while the licence was still valid
      const [licence] = await query<{ valid: boolean }>(
        `SELECT license_expiry >= ${KYIV_TODAY} AS valid FROM driver_profiles WHERE user_id = $1`,
        [trip.driverId],
        db
      );
      if (!licence?.valid) throw badRequest('Driver license has expired');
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
    await query(
      `UPDATE trips SET status = $2::trip_status,
         started_at = CASE WHEN $2::trip_status = 'in_progress' THEN now() ELSE started_at END,
         finished_at = CASE WHEN $2::trip_status = 'completed' THEN now() ELSE finished_at END
       WHERE id = $1`,
      [id, to],
      db
    );
  });
  if (actor.role === 'driver' && (to === 'in_progress' || to === 'completed')) {
    await notifyRoles(['admin', 'manager'], {
      type: 'trip_status',
      title: to === 'in_progress' ? `Рейс №${id} розпочато` : `Рейс №${id} завершено`,
      link: `/trips/${id}`,
      params: { tripId: id, status: to },
    });
  }
  return getTrip(actor, id);
}
