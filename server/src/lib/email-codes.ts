import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { env } from '../config/env.js';
import { query } from '../db/pool.js';
import { HttpError } from './http-error.js';
import { sendMail } from './mailer.js';

export type CodePurpose = 'login' | 'enable';

const CODE_TTL_MINUTES = 10;
const MAX_ATTEMPTS = 5;
const RESEND_AFTER_SECONDS = 60;

const hash = (userId: string, code: string) => createHmac('sha256', env.JWT_SECRET).update(`${userId}:${code}`).digest('hex');

/** "driver@cargopulse.local" -> "d*****@cargopulse.local": shown on the login page instead of the address */
export const maskEmail = (email: string) => email.replace(/^(.)(.*)(@.*)$/, (_m, a: string, b: string, c: string) => a + '*'.repeat(Math.max(3, b.length)) + c);

const SUBJECTS: Record<CodePurpose, string> = {
  login: 'Код для входу в CargoPulse',
  enable: 'Підтвердження двофакторної автентифікації',
};
// Follows "ваш код" directly, so the clause carries its own leading space or comma
const ACTIONS: Record<CodePurpose, string> = {
  login: ' для входу в систему',
  enable: ', щоб увімкнути вхід з кодом на пошту',
};

/** Creates a 6-digit code, replaces earlier codes of the same purpose and e-mails it. */
export async function sendEmailCode(user: { id: string; email: string; first_name: string }, purpose: CodePurpose) {
  const [last] = await query<{ age: number }>(
    `SELECT EXTRACT(EPOCH FROM now() - created_at)::int AS age FROM email_codes
     WHERE user_id = $1 AND purpose = $2 ORDER BY created_at DESC LIMIT 1`,
    [user.id, purpose]
  );
  if (last && last.age < RESEND_AFTER_SECONDS) {
    throw new HttpError(429, `A new code can be requested in ${RESEND_AFTER_SECONDS - last.age} s`);
  }

  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  await query('DELETE FROM email_codes WHERE user_id = $1 AND purpose = $2', [user.id, purpose]);
  await query(
    `INSERT INTO email_codes (user_id, purpose, code_hash, expires_at) VALUES ($1, $2, $3, now() + make_interval(mins => $4))`,
    [user.id, purpose, hash(String(user.id), code), CODE_TTL_MINUTES]
  );
  try {
    await sendMail({
      to: user.email,
      subject: SUBJECTS[purpose],
      text: `${user.first_name}, ваш код${ACTIONS[purpose]}: ${code}\nКод діє ${CODE_TTL_MINUTES} хвилин. Якщо ви не намагалися увійти, змініть пароль.`,
      html: letter(user.first_name, code, ACTIONS[purpose]),
    });
  } catch (error) {
    // A code nobody received must not block the next attempt for a minute
    await query('DELETE FROM email_codes WHERE user_id = $1 AND purpose = $2', [user.id, purpose]);
    console.error('E-mail code was not sent', error);
    throw new HttpError(503, 'Could not send the code, try again later');
  }
  return { email: maskEmail(user.email), expiresInMinutes: CODE_TTL_MINUTES, resendAfterSeconds: RESEND_AFTER_SECONDS };
}

/** Checks the code; a correct code is deleted, a wrong one uses up an attempt. */
export async function checkEmailCode(userId: string, purpose: CodePurpose, code: string) {
  const [row] = await query<{ id: string; code_hash: string; attempts: number; expired: boolean }>(
    `SELECT id, code_hash, attempts, expires_at < now() AS expired FROM email_codes
     WHERE user_id = $1 AND purpose = $2 ORDER BY created_at DESC LIMIT 1`,
    [userId, purpose]
  );
  if (!row || row.expired || row.attempts >= MAX_ATTEMPTS) return false;
  const expected = Buffer.from(row.code_hash, 'hex');
  const actual = Buffer.from(hash(String(userId), code), 'hex');
  if (/^\d{6}$/.test(code) && timingSafeEqual(expected, actual)) {
    await query('DELETE FROM email_codes WHERE id = $1', [row.id]);
    return true;
  }
  await query('UPDATE email_codes SET attempts = attempts + 1 WHERE id = $1', [row.id]);
  return false;
}

function letter(name: string, code: string, action: string) {
  return `<!doctype html><html><body style="margin:0;background:#F5F6FB;font-family:Segoe UI,Arial,sans-serif;color:#1E1B4B">
  <table width="100%" cellpadding="0" cellspacing="0" style="padding:32px 12px"><tr><td align="center">
    <table width="440" cellpadding="0" cellspacing="0" style="background:#fff;border-radius:14px;padding:28px 32px">
      <tr><td style="font-size:20px;font-weight:700;padding-bottom:18px">Cargo<span style="color:#4F46E5">Pulse</span></td></tr>
      <tr><td style="font-size:15px;line-height:1.5">${name}, ваш код${action}:</td></tr>
      <tr><td style="font-size:34px;font-weight:700;letter-spacing:8px;padding:18px 0;color:#4F46E5">${code}</td></tr>
      <tr><td style="font-size:13px;color:#6B7280;line-height:1.5">Код діє ${CODE_TTL_MINUTES} хвилин і може бути використаний лише один раз.
        Якщо ви не намагалися увійти, нікому не повідомляйте код і змініть пароль.</td></tr>
    </table>
  </td></tr></table></body></html>`;
}
