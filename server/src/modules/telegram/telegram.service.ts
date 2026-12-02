import { createHash, randomBytes } from 'node:crypto';
import { env } from '../../config/env.js';
import { query, withTransaction } from '../../db/pool.js';
import { badRequest, HttpError } from '../../lib/http-error.js';
import {
  answerCallback,
  callTelegram,
  downloadFile,
  editMessage,
  escapeHtml,
  type InlineKeyboard,
  sendMessage,
  TelegramError,
  type TgCallbackQuery,
  type TgMessage,
  type TgUpdate,
} from '../../lib/telegram.js';
import type { UserRole } from '../../lib/tokens.js';
import { addNotificationChannel, type NotificationInput } from '../notifications/notifications.service.js';
import { changeOrderStatus } from '../orders/orders.service.js';
import { uploadProof } from '../proofs/proofs.service.js';
import { changeTripStatus, getTrip } from '../trips/trips.service.js';

const LINK_TTL_MINUTES = 10;
const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

type Actor = { id: string; role: UserRole; firstName: string };

let botUsername = env.TELEGRAM_BOT_USERNAME ?? null;
const enabled = () => Boolean(env.TELEGRAM_BOT_TOKEN);

/* ---------- Linking the chat from the profile ---------- */

export async function getStatus(userId: string) {
  const [user] = await query<{ chatId: string | null; username: string | null }>(
    'SELECT telegram_chat_id AS "chatId", telegram_username AS username FROM users WHERE id = $1',
    [userId]
  );
  return { enabled: enabled(), botUsername, linked: Boolean(user?.chatId), username: user?.username ?? null };
}

/** One-time deep link t.me/<bot>?start=<token>; opening it in Telegram links the chat to the user. */
export async function createLink(userId: string) {
  if (!enabled() || !botUsername) throw badRequest('Telegram bot is not configured');
  // 24 random bytes = 32 base64url characters, within the 64 allowed for the start parameter
  const token = randomBytes(24).toString('base64url');
  const [{ expiresAt }] = await query<{ expiresAt: string }>(
    `UPDATE users SET telegram_link_hash = $2, telegram_link_expires_at = now() + make_interval(mins => $3)
     WHERE id = $1 RETURNING telegram_link_expires_at AS "expiresAt"`,
    [userId, hashToken(token), LINK_TTL_MINUTES]
  );
  return { url: `https://t.me/${botUsername}?start=${token}`, expiresAt };
}

export async function unlink(userId: string) {
  const [user] = await query<{ chatId: string | null }>(
    `UPDATE users u SET telegram_chat_id = NULL, telegram_username = NULL
     FROM (SELECT telegram_chat_id FROM users WHERE id = $1) old
     WHERE u.id = $1 RETURNING old.telegram_chat_id AS "chatId"`,
    [userId]
  );
  if (user?.chatId && enabled()) {
    await sendMessage(user.chatId, 'Чат від’єднано від CargoPulse. Сповіщення сюди більше не надходитимуть.', { reply: [] }).catch(() => {});
  }
  return getStatus(userId);
}

/**
 * A chat belongs to one account at a time. Linking it to another account (the link comes from that account's
 * profile, so the person controls both) moves it there; the previous account is returned to tell the user.
 */
async function linkChat(token: string, chatId: number, username: string | undefined) {
  return withTransaction(async (db) => {
    const [user] = await query<{ id: string; firstName: string }>(
      `SELECT id, first_name AS "firstName" FROM users
       WHERE telegram_link_hash = $1 AND telegram_link_expires_at > now() AND is_active FOR UPDATE`,
      [hashToken(token)],
      db
    );
    if (!user) return null;
    const [previous] = await query<{ email: string }>(
      `UPDATE users SET telegram_chat_id = NULL, telegram_username = NULL
       WHERE telegram_chat_id = $1 AND id <> $2 RETURNING email`,
      [chatId, user.id],
      db
    );
    await query(
      `UPDATE users SET telegram_chat_id = $2, telegram_username = $3, telegram_link_hash = NULL, telegram_link_expires_at = NULL
       WHERE id = $1`,
      [user.id, chatId, username ?? null],
      db
    );
    return { ...user, previousEmail: previous?.email ?? null };
  });
}

async function actorByChat(chatId: number): Promise<Actor | null> {
  const [user] = await query<Actor>(
    'SELECT id, role, first_name AS "firstName" FROM users WHERE telegram_chat_id = $1 AND is_active',
    [chatId]
  );
  return user ?? null;
}

/* ---------- Trip card ---------- */

const KEYBOARD = [[{ text: '🚚 Мій рейс' }], [{ text: 'ℹ️ Допомога' }]];
const STOP_ICONS: Record<string, string> = { planned: '🕓', in_transit: '🚚', delivered: '✅', delayed: '⏰', cancelled: '✖️', new: '🕓' };
const PROOF_STATUS: Record<string, string> = {
  pending: 'ТТН перевіряється',
  needs_review: 'ТТН у менеджера',
  approved: 'ТТН ✔',
  rejected: 'ТТН відхилено ✖',
};
const TRIP_STATUS: Record<string, string> ={ planned: 'заплановано', in_progress: 'в дорозі', completed: 'завершено', cancelled: 'скасовано' };

const time = (iso: string | null) =>
  iso ? new Intl.DateTimeFormat('uk-UA', { timeZone: 'Europe/Kyiv', hour: '2-digit', minute: '2-digit' }).format(new Date(iso)) : '—';
const date = (iso: string) => new Intl.DateTimeFormat('uk-UA', { timeZone: 'Europe/Kyiv', day: '2-digit', month: '2-digit' }).format(new Date(iso));
const hours = (periods: { from: number; to: number }[]) =>
  periods.map((p) => `${String(p.from).padStart(2, '0')}:00–${String(p.to).padStart(2, '0')}:00`).join(', ');

/** The trip the driver works on: the one in progress, otherwise the nearest planned one. */
async function currentTripId(driverId: string) {
  const [trip] = await query<{ id: string }>(
    `SELECT id FROM trips WHERE driver_id = $1 AND (status = 'in_progress'
       OR (status = 'planned' AND (departure_at AT TIME ZONE 'Europe/Kyiv')::date >= (now() AT TIME ZONE 'Europe/Kyiv')::date))
     ORDER BY status = 'in_progress' DESC, departure_at LIMIT 1`,
    [driverId]
  );
  return trip ? Number(trip.id) : null;
}

type Trip = Awaited<ReturnType<typeof getTrip>>;

function tripCard(trip: Trip): { text: string; keyboard: InlineKeyboard } {
  const stops = trip.orders;
  const lines = [
    `🚚 <b>Рейс №${trip.id}</b> · ${escapeHtml(trip.routeName ?? 'без маршруту')}`,
    `Виїзд ${date(trip.departureAt)} о ${time(trip.departureAt)} · ${trip.distanceKm ?? '—'} км · повернення ≈ ${time(trip.plannedReturnAt)}`,
    `Статус: <b>${TRIP_STATUS[trip.status]}</b> · доставлено ${stops.filter((o) => o.status === 'delivered').length} з ${stops.length}`,
  ];
  const alertRegions = [...new Set(stops.filter((o) => o.alertActive).map((o) => o.region))];
  if (alertRegions.length) lines.push(`\n🚨 <b>Повітряна тривога:</b> ${escapeHtml(alertRegions.join(', '))}. За потреби перечекайте в укритті.`);
  lines.push('');
  stops.forEach((o, i) => {
    lines.push(`${STOP_ICONS[o.status] ?? '•'} <b>${i + 1}. ${escapeHtml(o.pointName)}</b> — ${escapeHtml(o.address)}`);
    const details = [`${o.number}`, `${o.weightKg} кг`, `прибуття ≈ ${time(o.plannedArrivalAt)}`];
    if (o.proofStatus) details.push(PROOF_STATUS[o.proofStatus] ?? o.proofStatus);
    lines.push(`    ${details.join(' · ')}`);
    if (o.outageAtArrival) lines.push(`    ⚡ <b>Немає світла під час прибуття</b> (${hours(o.outagePeriods)})`);
    else if (o.outagePeriods.length) lines.push(`    ⚡ Відключення: ${hours(o.outagePeriods)}`);
  });

  const keyboard: InlineKeyboard = [];
  if (trip.status === 'planned') keyboard.push([{ text: '▶️ Почати рейс', callback_data: `start:${trip.id}` }]);
  if (trip.status === 'in_progress') {
    stops.forEach((o, i) => {
      const row: { text: string; callback_data: string }[] = [];
      if (o.status === 'in_transit' || o.status === 'delayed') row.push({ text: `✅ ${i + 1}`, callback_data: `deliver:${o.id}` });
      if (o.status === 'in_transit') row.push({ text: `⏰ ${i + 1}`, callback_data: `delay:${o.id}` });
      if (['in_transit', 'delayed', 'delivered'].includes(o.status) && (!o.proofStatus || o.proofStatus === 'rejected')) {
        row.push({ text: `📷 ТТН ${i + 1}`, callback_data: `photo:${o.id}` });
      }
      if (row.length) keyboard.push(row);
    });
    keyboard.push([{ text: '🏁 Завершити рейс', callback_data: `finish:${trip.id}` }]);
  }
  keyboard.push([{ text: '🔄 Оновити', callback_data: `trip:${trip.id}` }]);
  return { text: lines.join('\n'), keyboard };
}

async function showTrip(chatId: number, actor: Actor, tripId: number | null, messageId?: number) {
  if (!tripId) {
    await sendMessage(chatId, 'Поточних і запланованих рейсів немає. Коли диспетчер призначить рейс, я надішлю сповіщення.', { reply: KEYBOARD });
    return;
  }
  const card = tripCard(await getTrip(actor, tripId));
  if (messageId) await editMessage(chatId, messageId, card.text, card.keyboard).catch(() => sendMessage(chatId, card.text, { inline: card.keyboard }));
  else await sendMessage(chatId, card.text, { inline: card.keyboard });
}

/* ---------- Updates ---------- */

const HELP = [
  '<b>CargoPulse — бот для водіїв</b>',
  '',
  '🚚 <b>Мій рейс</b> — зупинки, час прибуття, тривоги й відключення світла',
  '✅ — позначити зупинку доставленою, ⏰ — затримка',
  '📷 — надіслати фото підписаної ТТН (автоматична перевірка)',
  '▶️ / 🏁 — почати й завершити рейс',
  '',
  'Сповіщення про нові рейси, тривоги й рішення щодо ТТН приходять сюди автоматично.',
].join('\n');

// Order waiting for a photo, by chat; kept in memory because the choice is only valid for a few minutes
const awaitingPhoto = new Map<number, { orderId: number; number: string; until: number }>();

// Server messages are in English; the ones a driver can trigger are translated here
const ERRORS: Record<string, string> = {
  'Photo can be uploaded only during the trip': 'Фото можна надіслати лише під час рейсу',
  'Only JPEG and PNG photos are accepted': 'Приймаються лише фото JPEG або PNG',
  'File is not a valid image': 'Файл не є зображенням',
  Forbidden: 'Це не ваш рейс',
  'Driver license has expired': 'Ваше посвідчення водія прострочене. Зверніться до диспетчера',
};
const errorText = (error: unknown) => {
  if (error instanceof HttpError) return ERRORS[error.message] ?? `Не вдалося: ${error.message}`;
  console.error('Telegram bot action failed', error);
  return 'Не вдалося виконати дію, спробуйте ще раз';
};

async function onMessage(msg: TgMessage) {
  const chatId = msg.chat.id;
  if (msg.chat.type !== 'private') return;
  const text = msg.text?.trim() ?? '';

  if (text.startsWith('/start')) {
    const token = text.split(/\s+/)[1];
    if (token) {
      const user = await linkChat(token, chatId, msg.from?.username);
      if (!user) {
        await sendMessage(chatId, 'Посилання недійсне або застаріло. Відкрийте профіль у CargoPulse і отримайте нове.');
        return;
      }
      const moved = user.previousEmail ? `\nВід облікового запису ${escapeHtml(user.previousEmail)} чат від’єднано: один Telegram працює з одним обліковим записом.` : '';
      await sendMessage(chatId, `Вітаю, ${escapeHtml(user.firstName)}! Чат під’єднано до CargoPulse.${moved}\n\n${HELP}`, { reply: KEYBOARD });
      return;
    }
  }

  const actor = await actorByChat(chatId);
  if (!actor) {
    await sendMessage(chatId, 'Щоб користуватися ботом, відкрийте <b>Профіль</b> у CargoPulse і натисніть «Під’єднати Telegram».');
    return;
  }

  const photo = msg.photo?.at(-1)?.file_id ?? (msg.document?.mime_type?.startsWith('image/') ? msg.document.file_id : undefined);
  if (photo) {
    const waiting = awaitingPhoto.get(chatId);
    if (!waiting || waiting.until < Date.now()) {
      await sendMessage(chatId, 'Спершу оберіть зупинку: відкрийте «🚚 Мій рейс» і натисніть 📷 біля потрібної.');
      return;
    }
    awaitingPhoto.delete(chatId);
    try {
      const buffer = await downloadFile(photo);
      const mimetype = msg.document?.mime_type ?? 'image/jpeg';
      await uploadProof(actor, waiting.orderId, { buffer, mimetype });
      await sendMessage(chatId, `📷 Фото ТТН ${escapeHtml(waiting.number)} отримано. Автоматична перевірка займе до хвилини, результат прийде сповіщенням.`);
    } catch (error) {
      await sendMessage(chatId, errorText(error));
    }
    return;
  }

  if (text === '/start' || text === '/help' || text === 'ℹ️ Допомога') {
    await sendMessage(chatId, HELP, { reply: KEYBOARD });
    return;
  }
  if (text === '/trip' || text === '🚚 Мій рейс') {
    if (actor.role !== 'driver') {
      await sendMessage(chatId, 'Рейси в боті доступні водіям. Вам сюди надходитимуть сповіщення CargoPulse.');
      return;
    }
    await showTrip(chatId, actor, await currentTripId(actor.id));
    return;
  }
  await sendMessage(chatId, 'Не зрозумів команду. Скористайтеся кнопками нижче.', { reply: KEYBOARD });
}

async function onCallback(cb: TgCallbackQuery) {
  const chatId = cb.message?.chat.id;
  if (!chatId || !cb.data) return answerCallback(cb.id);
  const actor = await actorByChat(chatId);
  if (!actor) return answerCallback(cb.id, 'Чат не під’єднано до CargoPulse');
  const [action, rawId] = cb.data.split(':');
  const id = Number(rawId);
  const messageId = cb.message?.message_id;

  try {
    switch (action) {
      case 'trip':
        await answerCallback(cb.id);
        return showTrip(chatId, actor, id, messageId);
      case 'start':
        await changeTripStatus(actor, id, 'in_progress');
        await answerCallback(cb.id, 'Рейс розпочато. Гарної дороги!');
        return showTrip(chatId, actor, id, messageId);
      case 'finish':
        await answerCallback(cb.id);
        return sendMessage(chatId, `Завершити рейс №${id}? Недоставлені зупинки отримають статус «Затримано».`, {
          inline: [[{ text: '🏁 Так, завершити', callback_data: `finishok:${id}` }, { text: 'Скасувати', callback_data: `trip:${id}` }]],
        });
      case 'finishok':
        await changeTripStatus(actor, id, 'completed');
        await answerCallback(cb.id, 'Рейс завершено');
        return showTrip(chatId, actor, id, messageId);
      case 'deliver':
      case 'delay': {
        const order = await changeOrderStatus(actor, id, action === 'deliver' ? 'delivered' : 'delayed');
        await answerCallback(cb.id, action === 'deliver' ? `${order.number}: доставлено` : `${order.number}: затримка, диспетчера повідомлено`);
        return showTrip(chatId, actor, Number(order.tripId), messageId);
      }
      case 'photo': {
        const [order] = await query<{ number: string }>('SELECT number FROM orders WHERE id = $1', [id]);
        if (!order) return answerCallback(cb.id, 'Замовлення не знайдено');
        awaitingPhoto.set(chatId, { orderId: id, number: order.number, until: Date.now() + 10 * 60_000 });
        await answerCallback(cb.id);
        return sendMessage(chatId, `📷 Надішліть фото підписаної ТТН для <b>${escapeHtml(order.number)}</b>: печатка й підпис мають бути видні.`);
      }
      default:
        return answerCallback(cb.id);
    }
  } catch (error) {
    await answerCallback(cb.id, errorText(error)).catch(() => {});
  }
}

export async function handleUpdate(update: TgUpdate) {
  if (update.message) await onMessage(update.message);
  else if (update.callback_query) await onCallback(update.callback_query);
}

/* ---------- Notifications ---------- */

/** Sends CargoPulse notifications to linked chats; a driver gets a button that opens the trip. */
async function deliverToTelegram(userIds: string[], input: NotificationInput) {
  const users = await query<{ chatId: string; role: UserRole }>(
    'SELECT telegram_chat_id AS "chatId", role FROM users WHERE id = ANY($1::bigint[]) AND telegram_chat_id IS NOT NULL AND is_active',
    [userIds]
  );
  const tripId = /^\/trips\/(\d+)$/.exec(input.link ?? '')?.[1];
  const icon = input.type === 'air_alert' ? (input.params?.active ? '🚨' : '✅') : '🔔';
  const text = `${icon} <b>${escapeHtml(input.title)}</b>${input.body ? `\n${escapeHtml(input.body)}` : ''}`;
  for (const user of users) {
    const inline = tripId && user.role === 'driver' ? [[{ text: '🚚 Відкрити рейс', callback_data: `trip:${tripId}` }]] : undefined;
    try {
      await sendMessage(user.chatId, text, inline ? { inline } : undefined);
    } catch (error) {
      // The user blocked the bot or deleted the chat: stop sending there
      if (error instanceof TelegramError && error.code === 403) {
        await query('UPDATE users SET telegram_chat_id = NULL, telegram_username = NULL WHERE telegram_chat_id = $1', [user.chatId]);
      } else throw error;
    }
  }
}

/* ---------- Long polling ---------- */

let running = false;

/** Starts the bot when a token is configured: long polling, so no public address is needed. */
export async function startTelegramBot() {
  if (!enabled() || running) return;
  running = true;
  try {
    const me = await callTelegram<{ username: string }>('getMe');
    botUsername = me.username;
    await callTelegram('setMyCommands', {
      commands: [
        { command: 'trip', description: 'Мій рейс' },
        { command: 'help', description: 'Допомога' },
      ],
    });
  } catch (error) {
    console.error('Telegram bot is off:', (error as Error).message);
    running = false;
    return;
  }
  addNotificationChannel(deliverToTelegram);
  console.log(`Telegram bot: @${botUsername}`);

  let offset = 0;
  const poll = async () => {
    let delay = 0;
    try {
      const updates = await callTelegram<TgUpdate[]>('getUpdates', { offset, timeout: 25, allowed_updates: ['message', 'callback_query'] }, 35_000);
      for (const update of updates) {
        offset = update.update_id + 1;
        await handleUpdate(update).catch((error) => console.error('Telegram update failed', error));
      }
    } catch (error) {
      // 409: another copy of the server polls with the same token
      delay = error instanceof TelegramError && error.code === 409 ? 30_000 : 5_000;
      console.error('Telegram polling failed:', (error as Error).message);
    }
    setTimeout(poll, delay);
  };
  poll();
}
