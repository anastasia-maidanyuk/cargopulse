import type { Db } from '../../db/pool.js';
import { query } from '../../db/pool.js';
import { badRequest } from '../../lib/http-error.js';

export const ORDER_STATUSES = ['new', 'planned', 'in_transit', 'delivered', 'delayed', 'cancelled'] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

/** Allowed manual transitions. Planning (new -> planned) and trip start are done by the trips module. */
export const ORDER_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  new: ['cancelled'],
  planned: ['cancelled'],
  in_transit: ['delivered', 'delayed'],
  delayed: ['delivered', 'cancelled'],
  delivered: [],
  cancelled: [],
};

/** Transitions a driver may perform on orders of their own trip. */
export const DRIVER_TRANSITIONS: Partial<Record<OrderStatus, OrderStatus[]>> = {
  in_transit: ['delivered', 'delayed'],
  delayed: ['delivered'],
};

export function assertTransition(from: OrderStatus, to: OrderStatus, allowed = ORDER_TRANSITIONS) {
  if (!allowed[from]?.includes(to)) throw badRequest(`Order status can't be changed from ${from} to ${to}`);
}

/** Writes new status for a set of orders and records the change in history. */
export async function setOrdersStatus(
  db: Db,
  orderIds: number[],
  to: OrderStatus,
  changedBy: string | null,
  extra: { clearTrip?: boolean } = {}
) {
  if (orderIds.length === 0) return;
  await query(
    `WITH changed AS (
       SELECT id, status AS from_status FROM orders WHERE id = ANY($1::bigint[]) FOR UPDATE
     ), updated AS (
       UPDATE orders o SET
         status = $2::order_status,
         updated_at = now(),
         delivered_at = CASE WHEN $2::order_status = 'delivered' THEN now() ELSE o.delivered_at END,
         trip_id = CASE WHEN $4::boolean THEN NULL ELSE o.trip_id END
       FROM changed c WHERE o.id = c.id
       RETURNING o.id
     )
     INSERT INTO order_status_history (order_id, from_status, to_status, changed_by)
     SELECT c.id, c.from_status, $2::order_status, $3::bigint FROM changed c WHERE c.from_status <> $2::order_status`,
    [orderIds, to, changedBy, extra.clearTrip ?? false],
    db
  );
}
