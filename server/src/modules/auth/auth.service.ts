import bcrypt from 'bcrypt';
import { pool, query } from '../../db/pool.js';
import { notFound, unauthorized } from '../../lib/http-error.js';
import {
  generateRefreshToken,
  hashToken,
  REFRESH_TTL_DAYS,
  signAccessToken,
  type UserRole,
} from '../../lib/tokens.js';
import type { LoginInput } from './auth.schemas.js';

export interface PublicUser {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  role: UserRole;
}

interface UserRow {
  id: string;
  email: string;
  first_name: string;
  last_name: string;
  role: UserRole;
  password_hash: string;
  is_active: boolean;
}

const toPublicUser = (row: UserRow): PublicUser => ({
  id: row.id,
  email: row.email,
  firstName: row.first_name,
  lastName: row.last_name,
  role: row.role,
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

  const refreshToken = await createSession(user.id);
  return {
    user: toPublicUser(user),
    accessToken: signAccessToken(user.id, user.role),
    refreshToken,
  };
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
