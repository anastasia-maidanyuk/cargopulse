import { z } from 'zod';
import { query } from '../../db/pool.js';
import { notFound } from '../../lib/http-error.js';
import { pagedQuery, pageQuerySchema, sqlWhere, updateById } from '../../lib/sql.js';

export const VEHICLE_TYPES = ['van', 'truck_3_5t', 'truck_7_5t', 'truck_12t', 'refrigerator', 'semi_trailer'] as const;
export const VEHICLE_STATUSES = ['available', 'on_trip', 'maintenance'] as const;

export const vehicleSchema = z.object({
  model: z.string().trim().min(2).max(100),
  licensePlate: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-ZА-ЯІЇЄ]{2}\d{4}[A-ZА-ЯІЇЄ]{2}$/, 'License plate must look like AA1234BB'),
  vin: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-HJ-NPR-Z0-9]{17}$/, 'VIN must contain 17 characters')
    .nullish(),
  type: z.enum(VEHICLE_TYPES),
  capacityKg: z.coerce.number().positive().max(40000),
  volumeM3: z.coerce.number().positive().max(120),
  mileageKm: z.coerce.number().int().min(0).max(5_000_000).default(0),
  status: z.enum(VEHICLE_STATUSES).default('available'),
});
export const vehicleUpdateSchema = vehicleSchema.partial();
export const vehicleListSchema = pageQuerySchema.extend({
  status: z.enum(VEHICLE_STATUSES).optional(),
  type: z.enum(VEHICLE_TYPES).optional(),
});

type VehicleInput = z.infer<typeof vehicleSchema>;

const SELECT = `v.id, v.model, v.license_plate AS "licensePlate", v.vin, v.type,
  v.capacity_kg AS "capacityKg", v.volume_m3 AS "volumeM3", v.mileage_km AS "mileageKm",
  v.status, v.created_at AS "createdAt"`;

export async function listVehicles(q: z.infer<typeof vehicleListSchema>) {
  const where = sqlWhere();
  if (q.status) where.and(`v.status = ${where.param(q.status)}`);
  if (q.type) where.and(`v.type = ${where.param(q.type)}`);
  if (q.search) {
    const s = where.param(`%${q.search}%`);
    where.and(`(v.model ILIKE ${s} OR v.license_plate ILIKE ${s} OR v.vin ILIKE ${s})`);
  }
  return pagedQuery({ select: SELECT, from: 'vehicles v', where, orderBy: 'v.model, v.license_plate', page: q.page, pageSize: q.pageSize });
}

export async function getVehicle(id: number) {
  const [vehicle] = await query(`SELECT ${SELECT} FROM vehicles v WHERE v.id = $1`, [id]);
  if (!vehicle) throw notFound('Vehicle not found');
  return vehicle;
}

export async function createVehicle(data: VehicleInput) {
  const [{ id }] = await query<{ id: number }>(
    `INSERT INTO vehicles (model, license_plate, vin, type, capacity_kg, volume_m3, mileage_km, status)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
    [data.model, data.licensePlate, data.vin ?? null, data.type, data.capacityKg, data.volumeM3, data.mileageKm, data.status]
  );
  return getVehicle(id);
}

export async function updateVehicle(id: number, data: Partial<VehicleInput>) {
  await updateById('vehicles', id, data, {
    model: 'model',
    licensePlate: 'license_plate',
    vin: 'vin',
    type: 'type',
    capacityKg: 'capacity_kg',
    volumeM3: 'volume_m3',
    mileageKm: 'mileage_km',
    status: 'status',
  });
  return getVehicle(id);
}

export async function deleteVehicle(id: number) {
  const rows = await query('DELETE FROM vehicles WHERE id = $1 RETURNING id', [id]);
  if (rows.length === 0) throw notFound('Vehicle not found');
}
