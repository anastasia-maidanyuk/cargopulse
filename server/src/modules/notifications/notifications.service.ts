import type { Response } from 'express';
import { type Db, pool, query } from '../../db/pool.js';
import { notFound } from '../../lib/http-error.js';
import type { UserRole } from '../../lib/tokens.js';

export interface NotificationInput {
  type: string;
  /** Ukrainian text: shown by older clients and when the interface doesn't know the type */
  title: string;
  body?: string;
  link?: string;
  /** Event data the interface uses to phrase the notification in the reader's language */
  params?: Record<string, unknown>;
}

/** Other delivery channels (the Telegram bot); registered at start-up, so this module doesn't depend on them. */
type Channel = (userIds: string[], input: NotificationInput) => Promise<void>;
const channels: Channel[] = [];
export function addNotificationChannel(channel: Channel) {
  channels.push(channel);
}

/** Open SSE connections by user id; a user may have several tabs open. */
const connections = new Map<string, Set<Response>>();
const HEARTBEAT_MS = 25_000;
let heartbeat: NodeJS.Timeout | null = null;

function startHeartbeat() {
  heartbeat ??= setInterval(() => {
    // A comment line keeps proxies from closing an idle connection
    for (const set of connections.values()) for (const res of set) res.write(': ping\n\n');
  }, HEARTBEAT_MS);
}

export function subscribe(userId: string, res: Response) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write('retry: 5000\n\n');
  const set = connections.get(userId) ?? new Set();
  set.add(res);
  connections.set(userId, set);
  startHeartbeat();

  res.on('close', () => {
    set.delete(res);
    if (set.size === 0) connections.delete(userId);
    if (connections.size === 0 && heartbeat) {
      clearInterval(heartbeat);
      heartbeat = null;
    }
  });
}

function push(userId: string, event: string, data: unknown) {
  for (const res of connections.get(userId) ?? []) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

/** Stores the notification for every recipient and pushes it to their open connections. */
export async function notifyUsers(userIds: string[], input: NotificationInput, db: Db = pool) {
  const unique = [...new Set(userIds.map(String))];
  if (unique.length === 0) return;
  const rows = await query<{ id: string; userId: string; createdAt: string }>(
    `INSERT INTO notifications (user_id, type, title, body, link, params)
     SELECT u, $2, $3, $4, $5, $6 FROM unnest($1::bigint[]) AS u
     RETURNING id, user_id AS "userId", created_at AS "createdAt"`,
    [unique, input.type, input.title, input.body ?? null, input.link ?? null, input.params ? JSON.stringify(input.params) : null],
    db
  );
  for (const row of rows) push(row.userId, 'notification', { id: row.id, ...input, createdAt: row.createdAt, readAt: null });
  // A failing channel must not break the action that caused the notification
  for (const channel of channels) channel(unique, input).catch((error) => console.error('Notification channel failed:', error));
}

export async function notifyRoles(roles: UserRole[], input: NotificationInput, db: Db = pool) {
  const users = await query<{ id: string }>('SELECT id FROM users WHERE role = ANY($1::user_role[]) AND is_active', [roles], db);
  await notifyUsers(users.map((u) => u.id), input, db);
}

export async function listNotifications(userId: string) {
  const items = await query(
    `SELECT id, type, title, body, link, params, read_at AS "readAt", created_at AS "createdAt"
     FROM notifications WHERE user_id = $1 ORDER BY created_at DESC, id DESC LIMIT 30`,
    [userId]
  );
  const [{ unread }] = await query<{ unread: number }>(
    'SELECT COUNT(*)::int AS unread FROM notifications WHERE user_id = $1 AND read_at IS NULL',
    [userId]
  );
  return { items, unread };
}

export async function markRead(userId: string, id: number) {
  const rows = await query('UPDATE notifications SET read_at = COALESCE(read_at, now()) WHERE id = $1 AND user_id = $2 RETURNING id', [id, userId]);
  if (rows.length === 0) throw notFound('Notification not found');
}

export async function markAllRead(userId: string) {
  await query('UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL', [userId]);
}
