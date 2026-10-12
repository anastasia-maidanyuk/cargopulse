import { query } from '../../db/pool.js';
import type { GroupBy, Period } from './reports.schemas.js';

// Trips belong to the Kyiv calendar day of their departure
const TRIP_DAY = `(t.departure_at AT TIME ZONE 'Europe/Kyiv')::date`;

const round = (value: number, digits = 1) => Math.round(value * 10 ** digits) / 10 ** digits;
const percent = (part: number, total: number) => (total > 0 ? round((part / total) * 100) : null);

export interface Summary {
  ordersTotal: number;
  byStatus: Record<string, number>;
  delivered: number;
  deliveredOnTime: number;
  onTimeRate: number | null;
  cancelled: number;
  totalWeightKg: number;
  tripsTotal: number;
  tripsCompleted: number;
  distanceKm: number;
  avgLoadPercent: number | null;
}

export async function getSummary({ from, to }: Period): Promise<Summary> {
  const [orders] = await query<{
    total: number;
    by_status: Record<string, number> | null;
    delivered: number;
    delivered_on_time: number;
    delayed: number;
    cancelled: number;
    weight: number;
  }>(
    `WITH o AS (
       SELECT o.*,
              EXISTS (SELECT 1 FROM order_status_history h WHERE h.order_id = o.id AND h.to_status = 'delayed') AS was_delayed
       FROM orders o WHERE o.planned_date BETWEEN $1 AND $2
     )
     SELECT COUNT(*)::int AS total,
            (SELECT jsonb_object_agg(status, n) FROM (SELECT status, COUNT(*)::int AS n FROM o GROUP BY status) s) AS by_status,
            COUNT(*) FILTER (WHERE status = 'delivered')::int AS delivered,
            COUNT(*) FILTER (WHERE status = 'delivered' AND NOT was_delayed)::int AS delivered_on_time,
            COUNT(*) FILTER (WHERE status = 'delayed')::int AS delayed,
            COUNT(*) FILTER (WHERE status = 'cancelled')::int AS cancelled,
            COALESCE(SUM(weight_kg) FILTER (WHERE status <> 'cancelled'), 0)::float AS weight
     FROM o`,
    [from, to]
  );

  const [trips] = await query<{ total: number; completed: number; distance: number; avg_load: number | null }>(
    `SELECT COUNT(*)::int AS total,
            COUNT(*) FILTER (WHERE t.status = 'completed')::int AS completed,
            COALESCE(SUM(t.distance_km), 0)::float AS distance,
            AVG(load.weight / v.capacity_kg * 100)::float AS avg_load
     FROM trips t
     JOIN vehicles v ON v.id = t.vehicle_id
     CROSS JOIN LATERAL (
       SELECT COALESCE(SUM(o.weight_kg), 0) AS weight FROM orders o WHERE o.trip_id = t.id AND o.status <> 'cancelled'
     ) load
     WHERE t.status <> 'cancelled' AND ${TRIP_DAY} BETWEEN $1 AND $2`,
    [from, to]
  );

  // On-time = delivered without ever being delayed, among all orders that reached an outcome
  const finished = orders.delivered + orders.delayed;
  return {
    ordersTotal: orders.total,
    byStatus: orders.by_status ?? {},
    delivered: orders.delivered,
    deliveredOnTime: orders.delivered_on_time,
    onTimeRate: percent(orders.delivered_on_time, finished),
    cancelled: orders.cancelled,
    totalWeightKg: round(orders.weight, 2),
    tripsTotal: trips.total,
    tripsCompleted: trips.completed,
    distanceKm: round(trips.distance, 2),
    avgLoadPercent: trips.avg_load === null ? null : round(trips.avg_load),
  };
}

export interface DynamicsRow {
  period: string;
  planned: number;
  delivered: number;
  cancelled: number;
}

export async function getOrdersDynamics({ from, to, groupBy }: Period & { groupBy: GroupBy }) {
  // generate_series gives every period, so days without orders appear as zeros
  return query<DynamicsRow>(
    `WITH periods AS (
       SELECT generate_series(date_trunc($3, $1::date), date_trunc($3, $2::date), ('1 ' || $3)::interval)::date AS period
     )
     SELECT to_char(p.period, 'YYYY-MM-DD') AS period,
            COUNT(o.id)::int AS planned,
            COUNT(o.id) FILTER (WHERE o.status = 'delivered')::int AS delivered,
            COUNT(o.id) FILTER (WHERE o.status = 'cancelled')::int AS cancelled
     FROM periods p
     LEFT JOIN orders o ON date_trunc($3, o.planned_date)::date = p.period AND o.planned_date BETWEEN $1 AND $2
     GROUP BY p.period
     ORDER BY p.period`,
    [from, to, groupBy]
  );
}

export interface DriverRow {
  driverId: string;
  driverName: string;
  trips: number;
  distanceKm: number;
  delivered: number;
  delayed: number;
  onTimeRate: number | null;
}

export async function getDriversReport({ from, to }: Period): Promise<DriverRow[]> {
  const rows = await query<Omit<DriverRow, 'onTimeRate'> & { onTime: number }>(
    `SELECT u.id AS "driverId", u.last_name || ' ' || u.first_name AS "driverName",
            COUNT(DISTINCT t.id)::int AS trips,
            COALESCE((SELECT SUM(t2.distance_km) FROM trips t2
                      WHERE t2.driver_id = u.id AND t2.status <> 'cancelled'
                        AND (t2.departure_at AT TIME ZONE 'Europe/Kyiv')::date BETWEEN $1 AND $2), 0)::float AS "distanceKm",
            COUNT(o.id) FILTER (WHERE o.status = 'delivered')::int AS delivered,
            COUNT(o.id) FILTER (WHERE o.status = 'delayed')::int AS delayed,
            COUNT(o.id) FILTER (WHERE o.status = 'delivered' AND NOT EXISTS (
              SELECT 1 FROM order_status_history h WHERE h.order_id = o.id AND h.to_status = 'delayed'))::int AS "onTime"
     FROM users u
     LEFT JOIN trips t ON t.driver_id = u.id AND t.status <> 'cancelled' AND ${TRIP_DAY} BETWEEN $1 AND $2
     LEFT JOIN orders o ON o.trip_id = t.id
     WHERE u.role = 'driver' AND u.is_active
     GROUP BY u.id
     ORDER BY trips DESC, "driverName"`,
    [from, to]
  );
  return rows.map(({ onTime, ...r }) => ({ ...r, distanceKm: round(r.distanceKm, 2), onTimeRate: percent(onTime, r.delivered + r.delayed) }));
}

export interface VehicleRow {
  vehicleId: string;
  model: string;
  licensePlate: string;
  trips: number;
  distanceKm: number;
  avgLoadPercent: number | null;
  mileageKm: number;
  status: string;
}

export async function getVehiclesReport({ from, to }: Period): Promise<VehicleRow[]> {
  const rows = await query<VehicleRow>(
    `SELECT v.id AS "vehicleId", v.model, v.license_plate AS "licensePlate",
            COUNT(t.id)::int AS trips,
            COALESCE(SUM(t.distance_km), 0)::float AS "distanceKm",
            AVG(load.weight / v.capacity_kg * 100)::float AS "avgLoadPercent",
            v.mileage_km AS "mileageKm", v.status
     FROM vehicles v
     LEFT JOIN trips t ON t.vehicle_id = v.id AND t.status <> 'cancelled' AND ${TRIP_DAY} BETWEEN $1 AND $2
     LEFT JOIN LATERAL (
       SELECT COALESCE(SUM(o.weight_kg), 0) AS weight FROM orders o WHERE o.trip_id = t.id AND o.status <> 'cancelled'
     ) load ON t.id IS NOT NULL
     GROUP BY v.id
     ORDER BY trips DESC, v.model`,
    [from, to]
  );
  return rows.map((r) => ({
    ...r,
    distanceKm: round(r.distanceKm, 2),
    avgLoadPercent: r.avgLoadPercent === null ? null : round(r.avgLoadPercent),
  }));
}

export interface TripRow {
  tripId: string;
  departureAt: string;
  routeName: string | null;
  driverName: string | null;
  vehicle: string | null;
  stops: number;
  delivered: number;
  distanceKm: number | null;
  loadPercent: number | null;
  status: string;
}

export async function getTripsReport({ from, to }: Period): Promise<TripRow[]> {
  return query<TripRow>(
    `SELECT t.id AS "tripId", t.departure_at AS "departureAt", r.name AS "routeName",
            d.last_name || ' ' || d.first_name AS "driverName",
            v.model || ' ' || v.license_plate AS vehicle,
            COUNT(o.id)::int AS stops,
            COUNT(o.id) FILTER (WHERE o.status = 'delivered')::int AS delivered,
            t.distance_km AS "distanceKm",
            ROUND((COALESCE(SUM(o.weight_kg) FILTER (WHERE o.status <> 'cancelled'), 0) / NULLIF(v.capacity_kg, 0) * 100)::numeric, 1)::float AS "loadPercent",
            t.status
     FROM trips t
     LEFT JOIN routes r ON r.id = t.route_id
     LEFT JOIN users d ON d.id = t.driver_id
     LEFT JOIN vehicles v ON v.id = t.vehicle_id
     LEFT JOIN orders o ON o.trip_id = t.id
     WHERE ${TRIP_DAY} BETWEEN $1 AND $2
     GROUP BY t.id, r.name, d.last_name, d.first_name, v.model, v.license_plate, v.capacity_kg
     ORDER BY t.departure_at, t.id`,
    [from, to]
  );
}

export async function getFullReport(period: Period, groupBy: GroupBy = 'day') {
  const [summary, dynamics, drivers, vehicles, trips] = await Promise.all([
    getSummary(period),
    getOrdersDynamics({ ...period, groupBy }),
    getDriversReport(period),
    getVehiclesReport(period),
    getTripsReport(period),
  ]);
  return { period, summary, dynamics, drivers, vehicles, trips };
}

export type FullReport = Awaited<ReturnType<typeof getFullReport>>;
