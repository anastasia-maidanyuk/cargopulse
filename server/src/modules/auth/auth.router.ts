import { type CookieOptions, type Response, Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { env } from '../../config/env.js';
import { ACCESS_TTL_SECONDS, REFRESH_TTL_DAYS } from '../../lib/tokens.js';
import { ACCESS_COOKIE, authenticate } from '../../middleware/auth.js';
import { validateBody } from '../../middleware/validate.js';
import { codeSchema, loginSchema, mfaVerifySchema, passwordChangeSchema } from './auth.schemas.js';
import * as authService from './auth.service.js';

const REFRESH_COOKIE = 'cp_refresh';

const baseCookie: CookieOptions = {
  httpOnly: true,
  sameSite: 'lax',
  secure: env.NODE_ENV === 'production',
};

function setAuthCookies(res: Response, accessToken: string, refreshToken: string) {
  res.cookie(ACCESS_COOKIE, accessToken, { ...baseCookie, path: '/', maxAge: ACCESS_TTL_SECONDS * 1000 });
  res.cookie(REFRESH_COOKIE, refreshToken, {
    ...baseCookie,
    path: '/api/auth',
    maxAge: REFRESH_TTL_DAYS * 24 * 60 * 60 * 1000,
  });
}

function clearAuthCookies(res: Response) {
  res.clearCookie(ACCESS_COOKIE, { ...baseCookie, path: '/' });
  res.clearCookie(REFRESH_COOKIE, { ...baseCookie, path: '/api/auth' });
}

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { message: 'Too many login attempts, try again in 15 minutes' },
});

export const authRouter = Router();

authRouter.post('/login', loginLimiter, validateBody(loginSchema), async (req, res) => {
  const result = await authService.login(req.body);
  if (result.mfaRequired) {
    res.json({ mfaRequired: true, mfaToken: result.mfaToken });
    return;
  }
  setAuthCookies(res, result.accessToken, result.refreshToken);
  res.json({ user: result.user });
});

// Codes are guessed by brute force otherwise: 10 attempts per 15 minutes, like the password
const codeLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { message: 'Too many attempts, try again in 15 minutes' },
});

authRouter.post('/2fa/verify', codeLimiter, validateBody(mfaVerifySchema), async (req, res) => {
  const { user, accessToken, refreshToken } = await authService.verifyMfa(req.body.mfaToken, req.body.code);
  setAuthCookies(res, accessToken, refreshToken);
  res.json({ user });
});

authRouter.post('/2fa/setup', authenticate, async (req, res) => {
  res.json(await authService.setupTwoFactor(req.user!.id));
});

authRouter.post('/2fa/enable', authenticate, codeLimiter, validateBody(codeSchema), async (req, res) => {
  res.json({ user: await authService.enableTwoFactor(req.user!.id, req.body.code) });
});

authRouter.post('/2fa/disable', authenticate, codeLimiter, validateBody(codeSchema), async (req, res) => {
  res.json({ user: await authService.disableTwoFactor(req.user!.id, req.body.code) });
});

const passwordLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: 'draft-8', legacyHeaders: false });

authRouter.post('/password', authenticate, passwordLimiter, validateBody(passwordChangeSchema), async (req, res) => {
  const { user, accessToken, refreshToken } = await authService.changePassword(
    req.user!.id,
    req.body.currentPassword,
    req.body.newPassword
  );
  setAuthCookies(res, accessToken, refreshToken);
  res.json({ user });
});

authRouter.post('/refresh', async (req, res) => {
  const token = req.cookies?.[REFRESH_COOKIE];
  if (!token) {
    res.status(401).json({ message: 'Session expired' });
    return;
  }
  try {
    const { user, accessToken, refreshToken } = await authService.refresh(token);
    setAuthCookies(res, accessToken, refreshToken);
    res.json({ user });
  } catch (error) {
    clearAuthCookies(res);
    throw error;
  }
});

authRouter.post('/logout', async (req, res) => {
  await authService.logout(req.cookies?.[REFRESH_COOKIE]);
  clearAuthCookies(res);
  res.status(204).end();
});

authRouter.get('/me', authenticate, async (req, res) => {
  res.json({ user: await authService.getMe(req.user!.id) });
});
