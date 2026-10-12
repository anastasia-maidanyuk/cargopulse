import type { RequestHandler } from 'express';
import { forbidden, unauthorized } from '../lib/http-error.js';
import { type UserRole, verifyAccessToken } from '../lib/tokens.js';

export const ACCESS_COOKIE = 'cp_access';

export const authenticate: RequestHandler = (req, _res, next) => {
  const header = req.headers.authorization;
  const token = req.cookies?.[ACCESS_COOKIE] ?? (header?.startsWith('Bearer ') ? header.slice(7) : undefined);
  if (!token) throw unauthorized();

  try {
    const payload = verifyAccessToken(token);
    req.user = { id: payload.sub, role: payload.role };
  } catch {
    throw unauthorized('Access token is invalid or expired');
  }
  next();
};

export const requireRole =
  (...roles: UserRole[]): RequestHandler =>
  (req, _res, next) => {
    if (!req.user) throw unauthorized();
    if (!roles.includes(req.user.role)) throw forbidden();
    next();
  };
