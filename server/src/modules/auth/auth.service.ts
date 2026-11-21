import bcrypt from 'bcrypt';
import { pool, query } from '../../db/pool.js';
import { decrypt, encrypt } from '../../lib/crypto.js';
import { badRequest, notFound, unauthorized } from '../../lib/http-error.js';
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
}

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
}

const toPublicUser = (row: UserRow): PublicUser => ({
  id: row.id,
  email: row.email,
  firstName: row.first_name,
  lastName: row.last_name,
  role: row.role,
  twoFactorEnabled: row.totp_enabled,
});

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
  if (user.totp_enabled) return { mfaRequired: true as const, mfaToken: signMfaToken(user.id) };
  return startSession(user);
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

/** Second step of the login: the code from the authenticator app opens the session. */
export async function verifyMfa(mfaToken: string, code: string) {
  let userId: string;
  try {
    userId = verifyMfaToken(mfaToken);
  } catch {
    throw unauthorized('Login session expired, enter the password again');
  }
  const user = await loadUser(userId);
  if (!user.totp_enabled || !user.totp_secret || !(await verifyTotp(decrypt(user.totp_secret), code))) {
    throw unauthorized('Incorrect code');
  }
  return startSession(user);
}

/** Generates a new secret; 2FA is turned on only after the user confirms a code from the app. */
export async function setupTwoFactor(userId: string) {
  const user = await loadUser(userId);
  if (user.totp_enabled) throw badRequest('Two-factor authentication is already enabled');
  const secret = createTotpSecret();
  await query('UPDATE users SET totp_secret = $2, updated_at = now() WHERE id = $1', [userId, encrypt(secret)]);
  return { secret, ...(await totpQr(secret, user.email)) };
}

export async function enableTwoFactor(userId: string, code: string) {
  const user = await loadUser(userId);
  if (user.totp_enabled) throw badRequest('Two-factor authentication is already enabled');
  if (!user.totp_secret) throw badRequest('Start the setup first');
  if (!(await verifyTotp(decrypt(user.totp_secret), code))) throw badRequest('Incorrect code');
  await query('UPDATE users SET totp_enabled = true, updated_at = now() WHERE id = $1', [userId]);
  return getMe(userId);
}

export async function disableTwoFactor(userId: string, code: string) {
  const user = await loadUser(userId);
  if (!user.totp_enabled || !user.totp_secret) throw badRequest('Two-factor authentication is not enabled');
  if (!(await verifyTotp(decrypt(user.totp_secret), code))) throw badRequest('Incorrect code');
  await query('UPDATE users SET totp_enabled = false, totp_secret = NULL, updated_at = now() WHERE id = $1', [userId]);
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
