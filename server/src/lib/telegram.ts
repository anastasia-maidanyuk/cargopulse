import { env } from '../config/env.js';

/** Minimal Telegram Bot API client: only the methods the driver bot needs. */

export interface TgUser {
  id: number;
  first_name: string;
  username?: string;
}

export interface TgMessage {
  message_id: number;
  chat: { id: number; type: string };
  from?: TgUser;
  text?: string;
  photo?: { file_id: string; width: number; height: number; file_size?: number }[];
  document?: { file_id: string; mime_type?: string; file_size?: number };
}

export interface TgCallbackQuery {
  id: string;
  from: TgUser;
  message?: TgMessage;
  data?: string;
}

export interface TgUpdate {
  update_id: number;
  message?: TgMessage;
  callback_query?: TgCallbackQuery;
}

export type InlineKeyboard = { text: string; callback_data: string }[][];
export type ReplyKeyboard = { text: string }[][];

export class TelegramError extends Error {
  constructor(
    message: string,
    readonly code: number
  ) {
    super(message);
  }
}

const base = () => `${env.TELEGRAM_API_URL}/bot${env.TELEGRAM_BOT_TOKEN}`;

export async function callTelegram<T>(method: string, body: Record<string, unknown> = {}, timeoutMs = 15_000): Promise<T> {
  const res = await fetch(`${base()}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const data = (await res.json()) as { ok: boolean; result: T; description?: string; error_code?: number };
  if (!data.ok) throw new TelegramError(data.description ?? `Telegram ${method} failed`, data.error_code ?? res.status);
  return data.result;
}

/** Text with HTML markup; user data must be passed through escapeHtml. */
export function sendMessage(chatId: number | string, text: string, markup?: { inline?: InlineKeyboard; reply?: ReplyKeyboard }) {
  const reply_markup = markup?.inline
    ? { inline_keyboard: markup.inline }
    : markup?.reply
      ? { keyboard: markup.reply, resize_keyboard: true, is_persistent: true }
      : undefined;
  return callTelegram<TgMessage>('sendMessage', { chat_id: chatId, text, parse_mode: 'HTML', link_preview_options: { is_disabled: true }, reply_markup });
}

export function editMessage(chatId: number | string, messageId: number, text: string, inline?: InlineKeyboard) {
  return callTelegram('editMessageText', {
    chat_id: chatId,
    message_id: messageId,
    text,
    parse_mode: 'HTML',
    link_preview_options: { is_disabled: true },
    reply_markup: inline ? { inline_keyboard: inline } : undefined,
  });
}

export function answerCallback(id: string, text?: string) {
  return callTelegram('answerCallbackQuery', { callback_query_id: id, text });
}

export async function downloadFile(fileId: string) {
  const file = await callTelegram<{ file_path?: string }>('getFile', { file_id: fileId });
  if (!file.file_path) throw new Error('Telegram file has no path');
  const res = await fetch(`${env.TELEGRAM_API_URL}/file/bot${env.TELEGRAM_BOT_TOKEN}/${file.file_path}`, { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`Telegram file download failed: ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

export const escapeHtml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
