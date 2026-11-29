import { generateSecret, generateURI, verify } from 'otplib';
import QRCode from 'qrcode';
import { env } from '../config/env.js';

/** RFC 6238 defaults: HMAC-SHA1, 6 digits, 30-second step — what authenticator apps expect. */
const STEP_SECONDS = 30;

export function createTotpSecret() {
  return generateSecret();
}

export async function totpQr(secret: string, accountName: string) {
  const uri = generateURI({ issuer: env.TOTP_ISSUER, label: accountName, secret });
  return { uri, qr: await QRCode.toDataURL(uri, { margin: 1, width: 240 }) };
}

/**
 * Accepts codes of the current and adjacent steps to tolerate clock drift between phone and server.
 * Returns the time step of the accepted code, or null; codes of steps up to `afterStep` are refused
 * so that a code which was already used can't be replayed.
 */
export async function verifyTotp(secret: string, code: string, afterStep?: number | null) {
  if (!/^\d{6}$/.test(code)) return null;
  const result = await verify({
    secret,
    token: code,
    epochTolerance: STEP_SECONDS,
    ...(afterStep != null ? { afterTimeStep: afterStep } : {}),
  });
  return result.valid && 'timeStep' in result ? result.timeStep : null;
}
