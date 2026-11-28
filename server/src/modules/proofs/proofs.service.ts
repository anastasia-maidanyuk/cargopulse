import { randomBytes } from 'node:crypto';
import sharp from 'sharp';
import { z } from 'zod';
import { query, withTransaction } from '../../db/pool.js';
import { badRequest, forbidden, notFound } from '../../lib/http-error.js';
import { idParam } from '../../lib/sql.js';
import { storage } from '../../lib/storage.js';
import type { UserRole } from '../../lib/tokens.js';
import { isAutoApproved, issuesText, visionProvider } from '../../lib/vision.js';
import { notifyRoles, notifyUsers } from '../notifications/notifications.service.js';
import { setOrdersStatus } from '../orders/order-status.js';

type Actor = { id: string; role: UserRole };

export const PROOF_STATUSES = ['pending', 'approved', 'needs_review', 'rejected'] as const;
export const proofListSchema = z.object({
  status: z.enum(PROOF_STATUSES).optional(),
  orderId: idParam.optional(),
  tripId: idParam.optional(),
});
export const reviewSchema = z.object({
  decision: z.enum(['approved', 'rejected']),
  comment: z.string().trim().max(500).optional(),
});

export const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
export const ALLOWED_PHOTO_TYPES = ['image/jpeg', 'image/png'];
const MAX_PHOTO_SIDE = 1600;

interface OrderForProof {
  id: string;
  number: string;
  status: string;
  clientName: string;
  city: string;
  address: string;
  driverId: string | null;
  tripId: string | null;
  tripStatus: string | null;
}

const PROOF_SELECT = `dp.id, dp.order_id AS "orderId", o.number AS "orderNumber", o.status AS "orderStatus",
  c.name AS "clientName", p.name AS "pointName", p.city, p.address, o.trip_id AS "tripId",
  dp.status, dp.ai_result AS "aiResult", dp.review_comment AS "reviewComment", dp.reviewed_at AS "reviewedAt",
  up.last_name || ' ' || up.first_name AS "uploadedBy", rv.last_name || ' ' || rv.first_name AS "reviewedBy",
  dp.created_at AS "createdAt"`;
const PROOF_FROM = `delivery_proofs dp
  JOIN orders o ON o.id = dp.order_id
  JOIN clients c ON c.id = o.client_id
  JOIN delivery_points p ON p.id = o.point_id
  LEFT JOIN trips t ON t.id = o.trip_id
  LEFT JOIN users up ON up.id = dp.uploaded_by
  LEFT JOIN users rv ON rv.id = dp.reviewed_by`;

async function loadOrder(orderId: number) {
  const [order] = await query<OrderForProof>(
    `SELECT o.id, o.number, o.status, c.name AS "clientName", p.city, p.address,
            t.driver_id AS "driverId", o.trip_id AS "tripId", t.status AS "tripStatus"
     FROM orders o JOIN clients c ON c.id = o.client_id JOIN delivery_points p ON p.id = o.point_id
     LEFT JOIN trips t ON t.id = o.trip_id WHERE o.id = $1`,
    [orderId]
  );
  if (!order) throw notFound('Order not found');
  return order;
}

async function getProof(id: number | string) {
  const [proof] = await query<{ id: string; status: string; orderId: string; orderNumber: string; orderStatus: string; tripId: string | null }>(
    `SELECT ${PROOF_SELECT}, t.driver_id AS "driverId", dp.uploaded_by AS "uploadedById", dp.file_path AS "filePath"
     FROM ${PROOF_FROM} WHERE dp.id = $1`,
    [id]
  );
  if (!proof) throw notFound('Proof not found');
  return proof as typeof proof & { driverId: string | null; uploadedById: string | null; filePath: string };
}

const publicProof = <T extends { filePath?: string; driverId?: unknown; uploadedById?: unknown }>(p: T) => {
  const { filePath: _f, driverId: _d, uploadedById: _u, ...rest } = p;
  return rest;
};

/** Saves the photo, runs the AI check and either approves the delivery or sends it to a manager. */
export async function uploadProof(actor: Actor, orderId: number, file: { buffer: Buffer; mimetype: string } | undefined) {
  if (!file) throw badRequest('Photo is required (field "photo")');
  if (!ALLOWED_PHOTO_TYPES.includes(file.mimetype)) throw badRequest('Only JPEG and PNG photos are accepted');

  const order = await loadOrder(orderId);
  if (actor.role === 'driver') {
    if (order.driverId !== actor.id) throw forbidden();
    if (order.tripStatus !== 'in_progress') throw badRequest('Photo can be uploaded only during the trip');
  }
  if (!['in_transit', 'delayed', 'delivered'].includes(order.status)) {
    throw badRequest(`Photo can't be attached to an order with status ${order.status}`);
  }

  const image = await sharp(file.buffer)
    .rotate()
    .resize({ width: MAX_PHOTO_SIDE, height: MAX_PHOTO_SIDE, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 82 })
    .toBuffer()
    .catch(() => {
      throw badRequest('File is not a valid image');
    });
  const key = `proofs/order-${orderId}/${Date.now()}-${randomBytes(4).toString('hex')}.jpg`;
  await storage.save(key, image, 'image/jpeg');

  const [{ id }] = await query<{ id: string }>(
    'INSERT INTO delivery_proofs (order_id, file_path, uploaded_by) VALUES ($1, $2, $3) RETURNING id',
    [orderId, key, actor.id]
  );

  if (!visionProvider) {
    await finishCheck(id, order, actor, false, { error: 'AI check is not configured', issues: ['ai_unavailable'] });
  } else {
    // The model may answer in a few seconds or in a minute, so the driver doesn't wait for it:
    // the photo stays "pending" and the result arrives as a notification
    void runAiCheck(id, order, actor, image);
  }
  return publicProof(await getProof(id));
}

async function runAiCheck(proofId: string, order: OrderForProof, uploadedBy: Actor, image: Buffer) {
  let aiResult: Record<string, unknown>;
  let approved = false;
  try {
    const check = await visionProvider!.checkWaybill(image, 'image/jpeg', {
      orderNumber: order.number,
      clientName: order.clientName,
      city: order.city,
      address: order.address,
    });
    approved = isAutoApproved(check);
    const { model, ...result } = check;
    aiResult = { ...result, provider: `gemini:${model}` };
  } catch (error) {
    console.error('AI check failed', error);
    aiResult = { error: 'AI check failed', issues: ['ai_failed'], provider: visionProvider!.name };
  }
  await finishCheck(proofId, order, uploadedBy, approved, aiResult).catch((error) => console.error('Saving AI check failed', error));
}

/** Stores the check result: approves the delivery or sends the photo to managers, and tells the driver. */
async function finishCheck(proofId: string, order: OrderForProof, uploadedBy: Actor, approved: boolean, aiResult: Record<string, unknown>) {
  await withTransaction(async (db) => {
    await query('UPDATE delivery_proofs SET status = $2, ai_result = $3 WHERE id = $1', [proofId, approved ? 'approved' : 'needs_review', aiResult], db);
    if (!approved) return;
    // The order may have changed while the model was thinking, so its current status is checked
    const [current] = await query<{ status: string }>('SELECT status FROM orders WHERE id = $1 FOR UPDATE', [order.id], db);
    if (current && ['in_transit', 'delayed'].includes(current.status)) {
      await setOrdersStatus(db, [Number(order.id)], 'delivered', uploadedBy.id);
    }
  });

  const issueCodes = (aiResult.issues as string[] | undefined) ?? [];
  const issues = issuesText(issueCodes);
  const link = order.tripId ? `/trips/${order.tripId}` : undefined;
  if (approved) {
    await notifyUsers([uploadedBy.id], {
      type: 'proof_approved',
      title: `Фото ТТН ${order.number} підтверджено автоматично`,
      body: 'Доставку зараховано',
      link,
      params: { number: order.number, auto: true },
    });
    return;
  }
  await notifyRoles(['admin', 'manager'], {
    type: 'proof_review',
    title: `Фото ТТН ${order.number} потребує перевірки`,
    body: issues || 'Автоматична перевірка не підтвердила документ',
    link: '/proofs',
    params: { number: order.number, issues: issueCodes },
  });
  // Without AI the driver already sees the status in the upload response; managers see it in the review queue
  if (visionProvider && uploadedBy.role === 'driver') {
    await notifyUsers([uploadedBy.id], {
      type: 'proof_sent_to_review',
      title: `Фото ТТН ${order.number} передано менеджеру`,
      body: issues || 'Автоматична перевірка не підтвердила документ',
      link,
      params: { number: order.number, issues: issueCodes },
    });
  }
}

/** Checks interrupted by a server restart would stay "pending" forever, so they go to a manager. */
export async function recoverPendingProofs() {
  const rows = await query<{ id: string }>(
    `UPDATE delivery_proofs
     SET status = 'needs_review', ai_result = '{"error": "AI check was interrupted", "issues": ["ai_interrupted"]}'
     WHERE status = 'pending' RETURNING id`
  );
  if (rows.length) {
    await notifyRoles(['admin', 'manager'], {
      type: 'proofs_interrupted',
      title: `Фото ТТН потребують перевірки: ${rows.length}`,
      body: 'Автоматичну перевірку перервано перезапуском сервера',
      link: '/proofs',
      params: { count: rows.length },
    });
  }
}

export async function listProofs(actor: Actor, q: z.infer<typeof proofListSchema>) {
  const params: unknown[] = [];
  const where: string[] = [];
  if (actor.role === 'driver') {
    params.push(actor.id);
    where.push(`t.driver_id = $${params.length}`);
  }
  if (q.status) {
    params.push(q.status);
    where.push(`dp.status = $${params.length}`);
  }
  if (q.orderId) {
    params.push(q.orderId);
    where.push(`dp.order_id = $${params.length}`);
  }
  if (q.tripId) {
    params.push(q.tripId);
    where.push(`o.trip_id = $${params.length}`);
  }
  return query(
    `SELECT ${PROOF_SELECT} FROM ${PROOF_FROM} ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
     ORDER BY dp.created_at DESC LIMIT 100`,
    params
  );
}

export async function getProofFile(actor: Actor, id: number) {
  const proof = await getProof(id);
  if (actor.role === 'driver' && proof.driverId !== actor.id) throw forbidden();
  return storage.read(proof.filePath);
}

export async function reviewProof(actor: Actor, id: number, input: z.infer<typeof reviewSchema>) {
  const proof = await getProof(id);
  if (proof.status !== 'needs_review') throw badRequest('Only photos waiting for review can be reviewed');

  await withTransaction(async (db) => {
    await query(
      `UPDATE delivery_proofs SET status = $2, reviewed_by = $3, review_comment = $4, reviewed_at = now() WHERE id = $1`,
      [id, input.decision, actor.id, input.comment ?? null],
      db
    );
    if (input.decision === 'approved' && ['in_transit', 'delayed'].includes(proof.orderStatus)) {
      await setOrdersStatus(db, [Number(proof.orderId)], 'delivered', actor.id);
    }
  });

  if (proof.uploadedById) {
    await notifyUsers([proof.uploadedById], {
      type: input.decision === 'approved' ? 'proof_approved' : 'proof_rejected',
      title: input.decision === 'approved' ? `Фото ТТН ${proof.orderNumber} підтверджено` : `Фото ТТН ${proof.orderNumber} відхилено`,
      body: input.comment || undefined,
      link: proof.tripId ? `/trips/${proof.tripId}` : undefined,
      params: { number: proof.orderNumber, comment: input.comment || null },
    });
  }
  return publicProof(await getProof(id));
}
