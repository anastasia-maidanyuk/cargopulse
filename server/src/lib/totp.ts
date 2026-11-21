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

/** Accepts codes of the current and adjacent steps to tolerate clock drift between phone and server. */
export async function verifyTotp(secret: string, code: string) {
  if (!/^\d{6}$/.test(code)) return false;
  const result = await verify({ secret, token: code, epochTolerance: STEP_SECONDS });
  return result.valid;
}
