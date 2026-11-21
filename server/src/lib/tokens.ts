import { createHash, randomBytes } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';

export type UserRole = 'admin' | 'manager' | 'driver';

export interface AccessPayload {
  sub: string;
  role: UserRole;
}

export const ACCESS_TTL_SECONDS = 15 * 60;
export const REFRESH_TTL_DAYS = 7;

export function signAccessToken(userId: string, role: UserRole) {
  return jwt.sign({ role }, env.JWT_SECRET, { subject: userId, expiresIn: ACCESS_TTL_SECONDS });
}

export function verifyAccessToken(token: string): AccessPayload {
  const payload = jwt.verify(token, env.JWT_SECRET) as AccessPayload & { purpose?: string };
  // An intermediate 2FA token must never work as an access token
  if (payload.purpose) throw new Error('Not an access token');
  return payload;
}

export const MFA_TTL_SECONDS = 5 * 60;

/** Short-lived token issued after a correct password when the second factor is still required. */
export function signMfaToken(userId: string) {
  return jwt.sign({ purpose: 'mfa' }, env.JWT_SECRET, { subject: userId, expiresIn: MFA_TTL_SECONDS });
}

export function verifyMfaToken(token: string) {
  const payload = jwt.verify(token, env.JWT_SECRET) as { sub: string; purpose?: string };
  if (payload.purpose !== 'mfa') throw new Error('Not an MFA token');
  return payload.sub;
}

export function generateRefreshToken() {
  return randomBytes(48).toString('base64url');
}

export function hashToken(token: string) {
  return createHash('sha256').update(token).digest('hex');
}
