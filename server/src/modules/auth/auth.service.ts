import bcrypt from 'bcrypt';
import { pool, query } from '../../db/pool.js';
import { decrypt, encrypt } from '../../lib/crypto.js';
import { checkEmailCode, maskEmail, sendEmailCode } from '../../lib/email-codes.js';
import { badRequest, HttpError, notFound, unauthorized } from '../../lib/http-error.js';
import { mailConfigured } from '../../lib/mailer.js';
import { createTotpSecret, totpQr, verifyTotp } from '../../lib/totp.js';
import {
  generateRefreshToken,
  hashToken,
  REFRESH_TTL_DAYS,
  signAccessToken,
  signMfaToken,
  type UserRole,
  verifyMfaToken,
} from '../../lib/tokens.js';
import type { LoginInput } from './auth.schemas.js';

export interface PublicUser {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  role: UserRole;
  twoFactorEnabled: boolean;
  /** Main method: the app when it is on, otherwise e-mail */
  twoFactorMethod: TwoFactorMethod | null;
  twoFactorMethods: TwoFactorMethod[];
}

export type TwoFactorMethod = 'totp' | 'email';

interface UserRow {
  id: string;
  email: string;
  first_name: string;
  last_name: string;
  role: UserRole;
  password_hash: string;
  is_active: boolean;
  totp_secret: string | null;
  totp_enabled: boolean;
  totp_setup_expires_at: Date | null;
  email_2fa_enabled: boolean;
  totp_last_step: string | null;
}

/** How long the QR code of the authenticator setup stays valid */
const TOTP_SETUP_TTL_SECONDS = 120;

const methodsOf = (row: UserRow): TwoFactorMethod[] => [
  ...(row.totp_enabled ? (['totp'] as const) : []),
  ...(row.email_2fa_enabled ? (['email'] as const) : []),
];
const methodOf = (row: UserRow): TwoFactorMethod | null => methodsOf(row)[0] ?? null;

const toPublicUser = (row: UserRow): PublicUser => ({
  id: row.id,
  email: row.email,
  firstName: row.first_name,
  lastName: row.last_name,
  role: row.role,
  twoFactorEnabled: methodOf(row) !== null,
  twoFactorMethod: methodOf(row),
  twoFactorMethods: methodsOf(row),
});

/** Sends the login code; a repeated login within a minute keeps the code that was already sent. */
async function sendLoginCode(user: UserRow) {
  try {
    return await sendEmailCode(user, 'login');
  } catch (error) {
    if (error instanceof HttpError && error.status === 429) return { email: maskEmail(user.email) };
    console.error('Login code was not sent', error);
    throw new HttpError(503, 'Could not send the code, try again later');
  }
}

/**
 * Checks a code from the authenticator app and remembers its time step, so the same code is refused next time.
 * The step is saved only if it is newer than the stored one, which also stops two parallel requests with one code.
 */
async function useTotpCode(user: UserRow, code: string) {
  if (!user.totp_secret) return false;
  const lastStep = user.totp_last_step == null ? null : Number(user.totp_last_step);
  const step = await verifyTotp(decrypt(user.totp_secret), code, lastStep);
  if (step == null) return false;
  const saved = await query(
    'UPDATE users SET totp_last_step = $2 WHERE id = $1 AND (totp_last_step IS NULL OR totp_last_step < $2) RETURNING id',
    [user.id, step]
  );
  return saved.length === 1;
}

async function createSession(userId: string) {
  const refreshToken = generateRefreshToken();
  await query(
    `INSERT INTO sessions (user_id, token_hash, expires_at)
     VALUES ($1, $2, now() + make_interval(days => $3))`,
    [userId, hashToken(refreshToken), REFRESH_TTL_DAYS]
  );
  return refreshToken;
}

// Compared against when the user is missing, so response time doesn't reveal which emails exist
const DUMMY_HASH = bcrypt.hashSync('cargopulse-dummy-password', 12);

export async function login({ email, password }: LoginInput) {
  const [user] = await query<UserRow>('SELECT * FROM users WHERE email = $1', [email]);
  const valid = await bcrypt.compare(password, user?.password_hash ?? DUMMY_HASH);
  if (!user || !valid || !user.is_active) throw unauthorized('Incorrect email or password');

  // Second step: no session yet, only a short-lived token to send together with the code
  const methods = methodsOf(user);
  const second = { mfaRequired: true as const, mfaToken: signMfaToken(user.id), methods };
  // With the app on, no letter is sent: the user asks for an e-mail code only when the app is not at hand
  if (user.totp_enabled) return { ...second, method: 'totp' as const, email: user.email_2fa_enabled ? maskEmail(user.email) : undefined };
  if (user.email_2fa_enabled) {
    const sent = await sendLoginCode(user);
    return { ...second, method: 'email' as const, email: sent.email };
  }
  return startSession(user);
}

function userIdFromMfaToken(mfaToken: string) {
  try {
    return verifyMfaToken(mfaToken);
  } catch {
    throw unauthorized('Login session expired, enter the password again');
  }
}

/** A new e-mail code during the second step of the login (at most once a minute). */
export async function resendLoginCode(mfaToken: string) {
  const user = await loadUser(userIdFromMfaToken(mfaToken));
  if (!user.email_2fa_enabled) throw badRequest('Two-factor authentication by e-mail is not enabled');
  return sendEmailCode(user, 'login');
}

async function startSession(user: UserRow) {
  const refreshToken = await createSession(user.id);
  return {
    mfaRequired: false as const,
    user: toPublicUser(user),
    accessToken: signAccessToken(user.id, user.role),
    refreshToken,
  };
}

async function loadUser(userId: string) {
  const [user] = await query<UserRow>('SELECT * FROM users WHERE id = $1 AND is_active', [userId]);
  if (!user) throw unauthorized('User not found or inactive');
  return user;
}

/** Second step of the login: the code from the authenticator app or from the e-mail opens the session. */
export async function verifyMfa(mfaToken: string, code: string) {
  const user = await loadUser(userIdFromMfaToken(mfaToken));
  // Either method is accepted: a code from the app or the last code sent by e-mail
  const valid =
    (user.totp_enabled ? await useTotpCode(user, code) : false) ||
    (user.email_2fa_enabled ? await checkEmailCode(user.id, 'login', code) : false);
  if (!valid) throw unauthorized('Incorrect code');
  return startSession(user);
}

/** E-mail as the second factor: a code is sent to confirm that the address receives letters. */
export async function requestEmailTwoFactor(userId: string) {
  const user = await loadUser(userId);
  if (user.email_2fa_enabled) throw badRequest('Two-factor authentication is already enabled');
  if (!mailConfigured) throw badRequest('E-mail sending is not configured');
  return sendEmailCode(user, 'enable');
}

export async function enableEmailTwoFactor(userId: string, code: string) {
  const user = await loadUser(userId);
  if (user.email_2fa_enabled) throw badRequest('Two-factor authentication is already enabled');
  if (!(await checkEmailCode(user.id, 'enable', code))) throw badRequest('Incorrect code');
  await query('UPDATE users SET email_2fa_enabled = true, updated_at = now() WHERE id = $1', [userId]);
  return getMe(userId);
}

/** Turning e-mail codes off asks for the password, so an open browser alone is not enough. */
export async function disableEmailTwoFactor(userId: string, password: string) {
  const user = await loadUser(userId);
  if (!user.email_2fa_enabled) throw badRequest('Two-factor authentication by e-mail is not enabled');
  if (!(await bcrypt.compare(password, user.password_hash))) throw badRequest('Current password is incorrect');
  await query('UPDATE users SET email_2fa_enabled = false, updated_at = now() WHERE id = $1', [userId]);
  await query(`DELETE FROM email_codes WHERE user_id = $1`, [userId]);
  return getMe(userId);
}

/** Generates a new secret; 2FA is turned on only after the user confirms a code from the app. */
export async function setupTwoFactor(userId: string) {
  const user = await loadUser(userId);
  if (user.totp_enabled) throw badRequest('Two-factor authentication is already enabled');
  const secret = createTotpSecret();
  const [{ expiresAt }] = await query<{ expiresAt: Date }>(
    `UPDATE users SET totp_secret = $2, totp_last_step = NULL, totp_setup_expires_at = now() + make_interval(secs => $3), updated_at = now()
     WHERE id = $1 RETURNING totp_setup_expires_at AS "expiresAt"`,
    [userId, encrypt(secret), TOTP_SETUP_TTL_SECONDS]
  );
  return { secret, ...(await totpQr(secret, user.email)), expiresAt, expiresInSeconds: TOTP_SETUP_TTL_SECONDS };
}

export async function enableTwoFactor(userId: string, code: string) {
  const user = await loadUser(userId);
  if (user.totp_enabled) throw badRequest('Two-factor authentication is already enabled');
  if (!user.totp_secret) throw badRequest('Start the setup first');
  if (!user.totp_setup_expires_at || user.totp_setup_expires_at.getTime() < Date.now()) {
    // The shown QR code is no longer valid: its secret is dropped so it can't be enabled later
    await query('UPDATE users SET totp_secret = NULL, totp_setup_expires_at = NULL WHERE id = $1', [userId]);
    throw badRequest('QR code has expired, start the setup again');
  }
  if (!(await useTotpCode(user, code))) throw badRequest('Incorrect code');
  await query('UPDATE users SET totp_enabled = true, totp_setup_expires_at = NULL, updated_at = now() WHERE id = $1', [userId]);
  return getMe(userId);
}

export async function disableTwoFactor(userId: string, code: string) {
  const user = await loadUser(userId);
  if (!user.totp_enabled || !user.totp_secret) throw badRequest('Two-factor authentication is not enabled');
  if (!(await useTotpCode(user, code))) throw badRequest('Incorrect code');
  await query('UPDATE users SET totp_enabled = false, totp_secret = NULL, totp_last_step = NULL, updated_at = now() WHERE id = $1', [userId]);
  return getMe(userId);
}

/** Own password change: other sessions are closed, the current one gets a fresh refresh token. */
export async function changePassword(userId: string, currentPassword: string, newPassword: string) {
  const user = await loadUser(userId);
  if (!(await bcrypt.compare(currentPassword, user.password_hash))) throw badRequest('Current password is incorrect');
  const hash = await bcrypt.hash(newPassword, 12);
  await query('UPDATE users SET password_hash = $2, updated_at = now() WHERE id = $1', [userId, hash]);
  await query('DELETE FROM sessions WHERE user_id = $1', [userId]);
  return startSession(user);
}

export async function refresh(refreshToken: string) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Rotation: the old refresh token is deleted and can't be reused
    const { rows } = await client.query<UserRow>(
      `DELETE FROM sessions s
       USING users u
       WHERE s.token_hash = $1 AND s.user_id = u.id
       RETURNING u.*, s.expires_at > now() AS session_valid`,
      [hashToken(refreshToken)]
    );
    const row = rows[0] as (UserRow & { session_valid: boolean }) | undefined;
    if (!row || !row.session_valid || !row.is_active) {
      await client.query('COMMIT');
      throw unauthorized('Session expired');
    }

    const newRefreshToken = generateRefreshToken();
    await client.query(
      `INSERT INTO sessions (user_id, token_hash, expires_at)
       VALUES ($1, $2, now() + make_interval(days => $3))`,
      [row.id, hashToken(newRefreshToken), REFRESH_TTL_DAYS]
    );
    await client.query('COMMIT');

    return {
      user: toPublicUser(row),
      accessToken: signAccessToken(row.id, row.role),
      refreshToken: newRefreshToken,
    };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

export async function logout(refreshToken: string | undefined) {
  if (!refreshToken) return;
  await query('DELETE FROM sessions WHERE token_hash = $1', [hashToken(refreshToken)]);
}

export async function getMe(userId: string) {
  const [user] = await query<UserRow>('SELECT * FROM users WHERE id = $1 AND is_active', [userId]);
  if (!user) throw notFound('User not found');
  return toPublicUser(user);
}
