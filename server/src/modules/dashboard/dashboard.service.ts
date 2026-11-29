import { query } from '../../db/pool.js';
import { routeGeometry } from '../../lib/routing.js';
import type { UserRole } from '../../lib/tokens.js';
import { getAlerts } from '../alerts/alerts.service.js';
import { getSummary } from '../reports/reports.service.js';
import { depot } from '../routes/routes.service.js';
import { getTrip } from '../trips/trips.service.js';

type Actor = { id: string; role: UserRole };

const TODAY = `(now() AT TIME ZONE 'Europe/Kyiv')::date`;
const TRIP_DAY = `(t.departure_at AT TIME ZONE 'Europe/Kyiv')::date`;
const LIST_LIMIT = 5;

/** Problems a dispatcher has to act on: photos to review, delays, orders without a route, overloads. */
async function attention() {
  const proofs = await query<{ id: string; orderNumber: string; tripId: string | null; issues: string[] | null; createdAt: string }>(
    `SELECT dp.id, o.number AS "orderNumber", o.trip_id AS "tripId", dp.ai_result -> 'issues' AS issues, dp.created_at AS "createdAt"
     FROM delivery_proofs dp JOIN orders o ON o.id = dp.order_id
     WHERE dp.status = 'needs_review' ORDER BY dp.created_at DESC`
  );
  const delayed = await query<{ id: string; number: string; pointName: string; tripId: string | null; plannedDate: string }>(
    `SELECT o.id, o.number, p.name AS "pointName", o.trip_id AS "tripId", o.planned_date AS "plannedDate"
     FROM orders o JOIN delivery_points p ON p.id = o.point_id
     WHERE o.status = 'delayed' AND o.planned_date >= ${TODAY} - 7
     ORDER BY o.planned_date DESC, o.id DESC`
  );
  const unassigned = await query<{ id: string; number: string; pointName: string; city: string }>(
    `SELECT o.id, o.number, p.name AS "pointName", p.city
     FROM orders o JOIN delivery_points p ON p.id = o.point_id
     WHERE o.status = 'new' AND o.planned_date = ${TODAY} + 1
       AND NOT EXISTS (SELECT 1 FROM route_points rp WHERE rp.point_id = o.point_id)
     ORDER BY o.id`
  );
  const overloaded = await query<{ tripId: string; routeName: string | null; weightKg: number; capacityKg: number }>(
    `SELECT t.id AS "tripId", r.name AS "routeName", SUM(o.weight_kg)::float AS "weightKg", v.capacity_kg AS "capacityKg"
     FROM trips t JOIN vehicles v ON v.id = t.vehicle_id LEFT JOIN routes r ON r.id = t.route_id
     JOIN orders o ON o.trip_id = t.id AND o.status <> 'cancelled'
     WHERE t.status IN ('planned', 'in_progress') AND ${TRIP_DAY} BETWEEN ${TODAY} AND ${TODAY} + 1
     GROUP BY t.id, r.name, v.capacity_kg
     HAVING SUM(o.weight_kg) > v.capacity_kg`
  );
  const [{ newTomorrow }] = await query<{ newTomorrow: number }>(
    `SELECT COUNT(*)::int AS "newTomorrow" FROM orders WHERE status = 'new' AND planned_date = ${TODAY} + 1`
  );
  return {
    proofs: { total: proofs.length, items: proofs.slice(0, LIST_LIMIT) },
    delayed: { total: delayed.length, items: delayed.slice(0, LIST_LIMIT) },
    unassignedTomorrow: { total: unassigned.length, items: unassigned.slice(0, LIST_LIMIT) },
    overloaded,
    newOrdersTomorrow: newTomorrow,
  };
}

/** Today's trips with stops, planned arrival times and the line along the roads for the map. */
async function todayTrips(actor: Actor) {
  const ids = await query<{ id: string }>(
    `SELECT t.id FROM trips t WHERE t.status <> 'cancelled' AND ${TRIP_DAY} = ${TODAY}
     ORDER BY CASE t.status WHEN 'in_progress' THEN 0 WHEN 'planned' THEN 1 ELSE 2 END, t.departure_at, t.id`
  );
  return Promise.all(
    ids.map(async ({ id }) => {
      const trip = await getTrip(actor, Number(id));
      // One point per stop in the order of the route; orders to the same point share the stop
      const stops: typeof trip.orders = [];
      for (const o of trip.orders) if (!stops.some((s) => s.pointId === o.pointId)) stops.push(o);
      const path = [depot, ...stops.map((s) => ({ latitude: Number(s.latitude), longitude: Number(s.longitude) })), depot];
      const geometry = await routeGeometry(path);
      return { ...trip, line: geometry.line, lineSource: geometry.source };
    })
  );
}

export async function getDashboard(actor: Actor) {
  const [{ today, monthStart }] = await query<{ today: string; monthStart: string }>(
    `SELECT ${TODAY}::text AS today, date_trunc('month', ${TODAY})::date::text AS "monthStart"`
  );
  const [trips, problems, month, alerts] = await Promise.all([
    todayTrips(actor),
    attention(),
    getSummary({ from: monthStart, to: today }),
    getAlerts(),
  ]);
  const orders = trips.flatMap((t) => t.orders).filter((o) => o.status !== 'cancelled');
  return {
    date: today,
    depot,
    kpis: {
      ordersToday: orders.length,
      deliveredToday: orders.filter((o) => o.status === 'delivered').length,
      tripsToday: trips.length,
      tripsInProgress: trips.filter((t) => t.status === 'in_progress').length,
      distanceTodayKm: Math.round(trips.reduce((s, t) => s + (t.distanceKm ?? 0), 0) * 100) / 100,
      onTimeRateMonth: month.onTimeRate,
      avgLoadMonth: month.avgLoadPercent,
    },
    attention: problems,
    risks: {
      alertsMode: alerts.mode,
      feedError: alerts.feed.error,
      // Only alerts where the company works; the full map of Ukraine is on the alerts page
      alerts: alerts.active.filter((a) => alerts.relevantRegions.includes(a.region)),
      outageStops: trips.flatMap((t) =>
        t.orders
          .filter((o) => o.outageAtArrival && o.status !== 'delivered' && o.status !== 'cancelled')
          .map((o) => ({ tripId: t.id, orderId: o.id, number: o.number, pointName: o.pointName, plannedArrivalAt: o.plannedArrivalAt }))
      ),
    },
    trips,
  };
}
