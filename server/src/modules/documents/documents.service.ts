import { env } from '../../config/env.js';
import { query, withTransaction } from '../../db/pool.js';
import { badRequest, forbidden, notFound } from '../../lib/http-error.js';
import { renderPdf } from '../../lib/pdf.js';
import { arrivalTimes, type StoredLeg } from '../../lib/routing.js';
import { storage } from '../../lib/storage.js';
import type { UserRole } from '../../lib/tokens.js';
import { formatDate, formatDateTime, formatNumber } from '../reports/report-labels.js';

type Actor = { id: string; role: UserRole };

interface TripRow {
  id: string;
  status: string;
  departureAt: string;
  distanceKm: number | null;
  durationMin: number | null;
  legs: StoredLeg[] | null;
  distanceSource: 'osrm' | 'haversine';
  routeName: string | null;
  driverId: string | null;
  driverName: string | null;
  licenseNumber: string | null;
  vehicleModel: string | null;
  licensePlate: string | null;
  vehicleType: string | null;
  capacityKg: number | null;
  mileageKm: number | null;
}

interface OrderRow {
  id: string;
  number: string;
  weightKg: number;
  volumeM3: number;
  places: number;
  comment: string | null;
  clientName: string;
  clientEdrpou: string | null;
  pointId: string;
  pointName: string;
  city: string;
  address: string;
  position: number | null;
}

const DOCUMENT_SELECT = `d.id, d.type, d.order_id AS "orderId", o.number AS "orderNumber", d.trip_id AS "tripId",
  d.created_at AS "createdAt"`;

async function loadTrip(tripId: number) {
  const [trip] = await query<TripRow>(
    `SELECT t.id, t.status, t.departure_at AS "departureAt", t.distance_km AS "distanceKm", r.name AS "routeName",
            t.duration_min AS "durationMin", t.route_legs AS "legs", COALESCE(t.distance_source, 'haversine') AS "distanceSource",
            t.driver_id AS "driverId", d.last_name || ' ' || d.first_name AS "driverName", dp.license_number AS "licenseNumber",
            v.model AS "vehicleModel", v.license_plate AS "licensePlate", v.type AS "vehicleType",
            v.capacity_kg AS "capacityKg", v.mileage_km AS "mileageKm"
     FROM trips t
     LEFT JOIN routes r ON r.id = t.route_id
     LEFT JOIN users d ON d.id = t.driver_id
     LEFT JOIN driver_profiles dp ON dp.user_id = t.driver_id
     LEFT JOIN vehicles v ON v.id = t.vehicle_id
     WHERE t.id = $1`,
    [tripId]
  );
  if (!trip) throw notFound('Trip not found');
  return trip;
}

function assertTripAccess(actor: Actor, trip: { driverId: string | null }) {
  if (actor.role === 'driver' && trip.driverId !== actor.id) throw forbidden();
}

/** Generates (or regenerates) the trip sheet and one waybill per active order of the trip. */
export async function generateForTrip(actor: Actor, tripId: number) {
  const trip = await loadTrip(tripId);
  if (trip.status === 'cancelled') throw badRequest('Documents are not generated for cancelled trips');
  const orders = await query<OrderRow>(
    `SELECT o.id, o.number, o.weight_kg AS "weightKg", o.volume_m3 AS "volumeM3", o.places, o.comment,
            c.name AS "clientName", c.edrpou AS "clientEdrpou", p.id AS "pointId", p.name AS "pointName", p.city, p.address, rp.position
     FROM orders o
     JOIN clients c ON c.id = o.client_id
     JOIN delivery_points p ON p.id = o.point_id
     LEFT JOIN route_points rp ON rp.point_id = p.id
     WHERE o.trip_id = $1 AND o.status <> 'cancelled'
     ORDER BY rp.position NULLS LAST, o.id`,
    [tripId]
  );
  if (orders.length === 0) throw badRequest('Trip has no orders');

  const carrier = { name: env.COMPANY_NAME, edrpou: env.COMPANY_EDRPOU, address: env.COMPANY_ADDRESS };
  const arrivals = arrivalTimes(trip.departureAt, trip.legs, env.SERVICE_MINUTES_PER_STOP);
  // "DD.MM.YYYY HH:mm" in Kyiv time -> "HH:mm"
  const timeOf = (d: Date) => formatDateTime(d.toISOString()).slice(-5);
  const common = {
    carrier,
    depotAddress: env.DEPOT_ADDRESS,
    date: formatDate(trip.departureAt),
    departure: formatDateTime(trip.departureAt),
    trip: { ...trip, distance: formatNumber(trip.distanceKm) },
  };

  const files: { type: 'waybill' | 'trip_sheet'; orderId: string | null; key: string; pdf: Buffer }[] = [];
  const totals = orders.reduce(
    (acc, o) => ({ weight: acc.weight + o.weightKg, volume: acc.volume + o.volumeM3, places: acc.places + o.places }),
    { weight: 0, volume: 0, places: 0 }
  );
  files.push({
    type: 'trip_sheet',
    orderId: null,
    key: `documents/trip-${tripId}/trip-sheet-${tripId}.pdf`,
    pdf: await renderPdf('trip-sheet', {
      ...common,
      stops: orders.map((o, i) => {
        const at = arrivals.byPoint.get(String(o.pointId));
        return { ...o, index: i + 1, weight: formatNumber(o.weightKg), volume: formatNumber(o.volumeM3), plannedArrival: at ? timeOf(at) : '' };
      }),
      totals: { weight: formatNumber(totals.weight), volume: formatNumber(totals.volume), places: totals.places },
      mileage: formatNumber(trip.mileageKm),
      plannedReturn: arrivals.returnAt ? timeOf(arrivals.returnAt) : '',
      distanceNote: trip.distanceSource === 'osrm' ? 'за дорогами' : 'по прямій',
    }),
  });
  for (const o of orders) {
    files.push({
      type: 'waybill',
      orderId: o.id,
      key: `documents/trip-${tripId}/waybill-${o.number}.pdf`,
      pdf: await renderPdf('waybill', {
        ...common,
        order: { ...o, weight: formatNumber(o.weightKg), volume: formatNumber(o.volumeM3) },
      }),
    });
  }

  for (const f of files) await storage.save(f.key, f.pdf, 'application/pdf');
  await withTransaction(async (db) => {
    await query('DELETE FROM documents WHERE trip_id = $1', [tripId], db);
    for (const f of files) {
      await query(
        'INSERT INTO documents (type, order_id, trip_id, file_path, created_by) VALUES ($1, $2, $3, $4, $5)',
        [f.type, f.orderId, tripId, f.key, actor.id],
        db
      );
    }
  });
  return listForTrip(actor, tripId);
}

export async function listForTrip(actor: Actor, tripId: number) {
  assertTripAccess(actor, await loadTrip(tripId));
  return query(
    `SELECT ${DOCUMENT_SELECT} FROM documents d LEFT JOIN orders o ON o.id = d.order_id
     WHERE d.trip_id = $1 ORDER BY d.type DESC, o.number`,
    [tripId]
  );
}

export async function getFile(actor: Actor, documentId: number) {
  const [doc] = await query<{ filePath: string; type: string; orderNumber: string | null; tripId: string; driverId: string | null }>(
    `SELECT d.file_path AS "filePath", d.type, o.number AS "orderNumber", d.trip_id AS "tripId", t.driver_id AS "driverId"
     FROM documents d LEFT JOIN orders o ON o.id = d.order_id LEFT JOIN trips t ON t.id = d.trip_id
     WHERE d.id = $1`,
    [documentId]
  );
  if (!doc) throw notFound('Document not found');
  assertTripAccess(actor, doc);
  const name = doc.type === 'waybill' ? `ttn-${doc.orderNumber}.pdf` : `trip-sheet-${doc.tripId}.pdf`;
  return { name, data: await storage.read(doc.filePath) };
}
