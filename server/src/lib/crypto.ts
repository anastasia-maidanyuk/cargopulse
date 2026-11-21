import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { env } from '../config/env.js';

// 256-bit key derived from the configured string, so any long random value can be used
const key = createHash('sha256').update(env.TOTP_ENCRYPTION_KEY).digest();
const IV_BYTES = 12;

/** AES-256-GCM; result is "iv.tag.ciphertext" in base64url. */
export function encrypt(plain: string) {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map((b) => b.toString('base64url')).join('.');
}

/** Throws if the value was changed or encrypted with another key (GCM authentication tag check). */
export function decrypt(value: string) {
  const [iv, tag, data] = value.split('.').map((part) => Buffer.from(part, 'base64url'));
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}
