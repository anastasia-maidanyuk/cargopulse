import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import nodemailer from 'nodemailer';
import { env } from '../config/env.js';

export interface Mail {
  to: string;
  subject: string;
  text: string;
  html: string;
}

/**
 * Letters go through the Brevo HTTP API when its key is set, otherwise by SMTP when it is configured;
 * without either, in development, they are kept as .eml files.
 */
export const mailConfigured = !!env.BREVO_API_KEY || !!env.SMTP_HOST || env.NODE_ENV !== 'production';

const smtp = env.SMTP_HOST
  ? nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_SECURE,
      auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
      // A blocked or unreachable server fails within seconds instead of holding the request for minutes
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 20_000,
    })
  : null;

// Development mailbox: the whole letter as it would be sent, readable by any mail client
const devMailbox = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: 'unix' });
const mailDir = path.resolve(env.STORAGE_DIR, 'mail');

/** "CargoPulse <no-reply@example.com>" -> { name: 'CargoPulse', email: 'no-reply@example.com' } */
export function parseAddress(address: string) {
  const match = /^\s*(.*?)\s*<([^>]+)>\s*$/.exec(address);
  return match ? { name: match[1].replace(/^"|"$/g, '') || undefined, email: match[2] } : { email: address.trim() };
}

async function sendWithBrevo(mail: Mail) {
  const res = await fetch(env.BREVO_API_URL, {
    method: 'POST',
    headers: { 'api-key': env.BREVO_API_KEY!, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      sender: parseAddress(env.MAIL_FROM),
      to: [{ email: mail.to }],
      subject: mail.subject,
      htmlContent: mail.html,
      textContent: mail.text,
    }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`Brevo answered ${res.status}: ${(await res.text()).slice(0, 300)}`);
}

export async function sendMail(mail: Mail) {
  if (env.BREVO_API_KEY) {
    await sendWithBrevo(mail);
    return;
  }
  const message = { from: env.MAIL_FROM, ...mail };
  if (smtp) {
    await smtp.sendMail(message);
    return;
  }
  if (env.NODE_ENV === 'production') throw new Error('Mail is not configured');
  const info = await devMailbox.sendMail(message);
  await mkdir(mailDir, { recursive: true });
  const file = path.join(mailDir, `${Date.now()}-${mail.to.replace(/[^\w.@-]/g, '_')}.eml`);
  await writeFile(file, info.message as Buffer);
  console.log(`[mail] "${mail.subject}" to ${mail.to} saved to ${file}`);
}
