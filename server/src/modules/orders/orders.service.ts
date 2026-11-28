import { z } from 'zod';
import { query, withTransaction } from '../../db/pool.js';
import { badRequest, forbidden, notFound } from '../../lib/http-error.js';
import { dateString, idParam, pagedQuery, pageQuerySchema, sqlWhere, updateById } from '../../lib/sql.js';
import type { UserRole } from '../../lib/tokens.js';
import { notifyRoles } from '../notifications/notifications.service.js';
import {
  assertTransition,
  DRIVER_TRANSITIONS,
  ORDER_STATUSES,
  type OrderStatus,
  setOrdersStatus,
} from './order-status.js';

export const orderSchema = z.object({
  clientId: idParam,
  pointId: idParam,
  weightKg: z.coerce.number().positive().max(25000),
  volumeM3: z.coerce.number().positive().max(90),
  places: z.coerce.number().int().min(1).max(1000).default(1),
  comment: z.string().trim().max(1000).nullish(),
  plannedDate: dateString,
});
export const orderUpdateSchema = orderSchema.partial();
export const orderStatusSchema = z.object({ status: z.enum(ORDER_STATUSES) });
export const orderListSchema = pageQuerySchema.extend({
  status: z.enum(ORDER_STATUSES).optional(),
  clientId: idParam.optional(),
  tripId: idParam.optional(),
  dateFrom: dateString.optional(),
  dateTo: dateString.optional(),
});

type Actor = { id: string; role: UserRole };
type OrderInput = z.infer<typeof orderSchema>;

const SELECT = `o.id, o.number, o.status, o.client_id AS "clientId", c.name AS "clientName",
  o.point_id AS "pointId", p.name AS "pointName", p.city, p.address, p.latitude, p.longitude,
  o.trip_id AS "tripId", o.weight_kg AS "weightKg", o.volume_m3 AS "volumeM3", o.places, o.comment,
  o.planned_date AS "plannedDate", o.delivered_at AS "deliveredAt",
  o.created_at AS "createdAt", o.updated_at AS "updatedAt"`;
const FROM = `orders o
  JOIN clients c ON c.id = o.client_id
  JOIN delivery_points p ON p.id = o.point_id
  LEFT JOIN trips t ON t.id = o.trip_id`;

export async function listOrders(actor: Actor, q: z.infer<typeof orderListSchema>) {
  const where = sqlWhere();
  if (actor.role === 'driver') where.and(`t.driver_id = ${where.param(actor.id)}`);
  if (q.status) where.and(`o.status = ${where.param(q.status)}`);
  if (q.clientId) where.and(`o.client_id = ${where.param(q.clientId)}`);
  if (q.tripId) where.and(`o.trip_id = ${where.param(q.tripId)}`);
  if (q.dateFrom) where.and(`o.planned_date >= ${where.param(q.dateFrom)}`);
  if (q.dateTo) where.and(`o.planned_date <= ${where.param(q.dateTo)}`);
  if (q.search) {
    const s = where.param(`%${q.search}%`);
    // Client and address are matched in the small directories first, so ILIKE doesn't run for every order
    where.and(
      `(o.number ILIKE ${s}
        OR o.client_id IN (SELECT id FROM clients WHERE name ILIKE ${s})
        OR o.point_id IN (SELECT id FROM delivery_points WHERE city ILIKE ${s} OR address ILIKE ${s}))`
    );
  }
  return pagedQuery({ select: SELECT, from: FROM, where, orderBy: 'o.planned_date DESC, o.id DESC', page: q.page, pageSize: q.pageSize });
}

async function findOrder(id: number) {
  const [order] = await query<{
    number: string;
    clientName: string;
    status: OrderStatus;
    clientId: string;
    pointId: string;
    tripId: string | null;
    driverId: string | null;
  }>(
    `SELECT ${SELECT}, t.driver_id AS "driverId" FROM ${FROM} WHERE o.id = $1`,
    [id]
  );
  if (!order) throw notFound('Order not found');
  return order;
}

function assertCanSee(actor: Actor, order: { driverId: string | null }) {
  if (actor.role === 'driver' && order.driverId !== actor.id) throw forbidden();
}

export async function getOrder(actor: Actor, id: number) {
  const order = await findOrder(id);
  assertCanSee(actor, order);
  const history = await query(
    `SELECT h.from_status AS "fromStatus", h.to_status AS "toStatus", h.changed_at AS "changedAt",
            u.first_name || ' ' || u.last_name AS "changedBy"
     FROM order_status_history h LEFT JOIN users u ON u.id = h.changed_by
     WHERE h.order_id = $1 ORDER BY h.changed_at, h.id`,
    [id]
  );
  const { driverId: _driverId, ...rest } = order;
  return { ...rest, history };
}

async function assertPointBelongsToClient(pointId: number, clientId: number) {
  const [point] = await query<{ clientId: string }>('SELECT client_id AS "clientId" FROM delivery_points WHERE id = $1', [pointId]);
  if (!point) throw badRequest('Delivery point not found');
  if (Number(point.clientId) !== clientId) throw badRequest('Delivery point belongs to another client');
}

export async function createOrder(actor: Actor, data: OrderInput) {
  await assertPointBelongsToClient(data.pointId, data.clientId);
  const id = await withTransaction(async (db) => {
    const [{ id }] = await query<{ id: number }>(
      `INSERT INTO orders (client_id, point_id, weight_kg, volume_m3, places, comment, planned_date)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [data.clientId, data.pointId, data.weightKg, data.volumeM3, data.places, data.comment ?? null, data.plannedDate],
      db
    );
    await query(
      `INSERT INTO order_status_history (order_id, from_status, to_status, changed_by) VALUES ($1, NULL, 'new', $2)`,
      [id, actor.id],
      db
    );
    return id;
  });
  return getOrder(actor, id);
}

export async function updateOrder(actor: Actor, id: number, data: Partial<OrderInput>) {
  const order = await findOrder(id);
  if (order.status !== 'new') throw badRequest('Only new orders can be edited');
  const clientId = data.clientId ?? Number(order.clientId);
  const pointId = data.pointId ?? Number(order.pointId);
  if (data.clientId || data.pointId) await assertPointBelongsToClient(pointId, clientId);
  await updateById('orders', id, { ...data, updatedAt: new Date() }, {
    clientId: 'client_id',
    pointId: 'point_id',
    weightKg: 'weight_kg',
    volumeM3: 'volume_m3',
    places: 'places',
    comment: 'comment',
    plannedDate: 'planned_date',
    updatedAt: 'updated_at',
  });
  return getOrder(actor, id);
}

export async function changeOrderStatus(actor: Actor, id: number, to: OrderStatus) {
  const order = await findOrder(id);
  if (actor.role === 'driver') {
    assertCanSee(actor, order);
    assertTransition(order.status, to, DRIVER_TRANSITIONS as Record<OrderStatus, OrderStatus[]>);
  } else {
    assertTransition(order.status, to);
  }
  await withTransaction((db) => setOrdersStatus(db, [id], to, actor.id, { clearTrip: to === 'cancelled' }));
  if (actor.role === 'driver' && to === 'delayed') {
    await notifyRoles(['admin', 'manager'], {
      type: 'order_delayed',
      title: `Затримка доставки ${order.number}`,
      body: order.clientName,
      link: order.tripId ? `/trips/${order.tripId}` : '/orders',
      params: { number: order.number, clientName: order.clientName },
    });
  }
  return getOrder(actor, id);
}

export async function deleteOrder(id: number) {
  const order = await findOrder(id);
  if (order.status !== 'new') throw badRequest('Only new orders can be deleted, cancel the order instead');
  await query('DELETE FROM orders WHERE id = $1', [id]);
}
