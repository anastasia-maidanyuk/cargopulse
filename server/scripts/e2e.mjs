// End-to-end API scenario on a temporary database.
// Creates cargopulse_e2e, applies migrations, starts the API on port 4100, runs the checks and drops the database.
// Usage: npm run test:e2e
import 'dotenv/config';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readdir, readFile, rm } from 'node:fs/promises';
import { generateSync } from 'otplib';
import pg from 'pg';
import sharp from 'sharp';

const baseUrl = process.env.DATABASE_URL;
if (!baseUrl) throw new Error('DATABASE_URL is not set');
const E2E_DB = 'cargopulse_e2e';
const e2eUrl = baseUrl.replace(/\/[^/?]+(\?|$)/, `/${E2E_DB}$1`);
const PORT = 4100;
const BASE = `http://127.0.0.1:${PORT}`;
const ADMIN = { email: 'e2e-admin@cargopulse.local', password: 'E2eAdmin12345' };
const STORAGE_DIR = 'storage-e2e';
// AI check and road routing are disabled so the scenario is deterministic and needs no network:
// every photo goes to manual review, distances are straight lines
const env = { ...process.env, DATABASE_URL: e2eUrl, PORT: String(PORT), SEED_ADMIN_EMAIL: ADMIN.email, SEED_ADMIN_PASSWORD: ADMIN.password, GEMINI_API_KEY: '', ROUTING_PROVIDER: 'haversine', GEOCODING_PROVIDER: 'none', SERVICE_MINUTES_PER_STOP: '15', STORAGE_DIR, ALERTS_API_TOKEN: '', SMTP_HOST: '', TELEGRAM_BOT_TOKEN: 'e2e-token', TELEGRAM_BOT_USERNAME: '', TELEGRAM_API_URL: 'http://127.0.0.1:4101' };

/**
 * Fake Telegram Bot API on port 4101: the bot of the API under test polls it for updates, and every
 * message the bot sends is recorded, so the bot is checked without a real Telegram account.
 */
const telegram = { updates: [], sent: [], nextUpdateId: 1, nextMessageId: 1 };
const fakeTelegram = createServer(async (req, res) => {
  let raw = '';
  for await (const chunk of req) raw += chunk;
  const body = raw ? JSON.parse(raw) : {};
  const ok = (result) => res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ ok: true, result }));
  if (req.url.startsWith('/file/')) {
    res.writeHead(200, { 'Content-Type': 'image/png' }).end(await sharp({ create: { width: 600, height: 800, channels: 3, background: '#fff' } }).png().toBuffer());
    return;
  }
  const method = req.url.split('/').pop();
  if (method === 'getMe') return ok({ id: 1, is_bot: true, first_name: 'CargoPulse', username: 'cp_e2e_bot' });
  if (method === 'getUpdates') {
    if (!telegram.updates.length) await new Promise((r) => setTimeout(r, 150));
    return ok(telegram.updates.splice(0));
  }
  if (method === 'getFile') return ok({ file_id: body.file_id, file_path: 'photos/ttn.png' });
  telegram.sent.push({ method, ...body });
  return ok({ message_id: telegram.nextMessageId++, chat: { id: body.chat_id, type: 'private' } });
});

/** Sends an update to the bot as if it came from Telegram and returns what the bot answered. */
async function tgSend(update) {
  const before = telegram.sent.length;
  telegram.updates.push({ update_id: telegram.nextUpdateId++, ...update });
  // The bot answers once it has handled the update; wait until the answers stop coming
  let last = -1;
  for (let i = 0; i < 40 && (telegram.sent.length === before || telegram.sent.length !== last); i++) {
    last = telegram.sent.length;
    await new Promise((r) => setTimeout(r, 150));
  }
  return telegram.sent.slice(before);
}
const tgText = (chatId, text) => tgSend({ message: { message_id: 1, chat: { id: chatId, type: 'private' }, from: { id: chatId, first_name: 'Test' }, text } });
const tgButton = (chatId, data) =>
  tgSend({ callback_query: { id: String(Math.random()), from: { id: chatId, first_name: 'Test' }, data, message: { message_id: 99, chat: { id: chatId, type: 'private' } } } });
const textOf = (answers) => answers.map((a) => a.text ?? '').join('\n');

/**
 * Codes of the authenticator app. A used code can't be used again, so successive checks take codes of the
 * previous, current and next 30-second step (the server accepts one step of clock drift either way).
 * A sequence starts early in a step, so all its codes stay within the accepted window.
 */
const totpCode = (secret, offsetSteps) => generateSync({ secret, epoch: Math.floor(Date.now() / 1000) + offsetSteps * 30 });
async function freshTotpStep() {
  const intoStep = Math.floor(Date.now() / 1000) % 30;
  if (intoStep > 15) await new Promise((r) => setTimeout(r, (31 - intoStep) * 1000));
}

/** Development mailbox of the API: the code from the newest letter to the address */
async function lastMailCode(to) {
  const dir = `${STORAGE_DIR}/mail`;
  const files = (await readdir(dir)).filter((f) => f.endsWith(`${to}.eml`)).sort();
  const raw = await readFile(`${dir}/${files[files.length - 1]}`, 'utf8');
  // Parts are base64 or quoted-printable encoded; the code is the only 6-digit number in the text
  const decoded = raw
    .split(/\r?\n\r?\n/)
    .map((part) => (/^[A-Za-z0-9+/=\r\n]+$/.test(part.trim()) ? Buffer.from(part, 'base64').toString('utf8') : part.replace(/=\r?\n/g, '')))
    .join('\n');
  return /\b(\d{6})\b/.exec(decoded)?.[1];
}

async function adminQuery(sql) {
  const client = new pg.Client({ connectionString: baseUrl });
  await client.connect();
  try {
    await client.query(sql);
  } finally {
    await client.end();
  }
}

function run(cmd, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { env, shell: true, stdio: 'inherit' });
    child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} ${args.join(' ')} exited with ${code}`))));
  });
}

async function waitForServer() {
  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch(`${BASE}/api/health`)).ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('Server did not start');
}

let failures = 0;
let passed = 0;
function check(condition, label) {
  if (condition) passed++;
  else failures++;
  console.log(`${condition ? 'OK  ' : 'FAIL'} ${label}`);
}

function client() {
  let cookie = '';
  return async (method, path, body, expect) => {
    const isForm = body instanceof FormData;
    const res = await fetch(BASE + path, {
      method,
      headers: isForm ? { cookie } : { 'Content-Type': 'application/json', cookie },
      body: isForm ? body : body ? JSON.stringify(body) : undefined,
    });
    const set = res.headers.getSetCookie();
    if (set.length) cookie = set.map((c) => c.split(';')[0]).join('; ');
    const text = await res.text();
    const data = text && res.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text;
    check(expect ? res.status === expect : res.ok, `${method} ${path} -> ${res.status}`);
    return data;
  };
}

async function scenario() {
  const admin = client();
  await admin('POST', '/api/auth/login', ADMIN);

  const c = await admin('POST', '/api/clients', { name: 'ТОВ «Тест»', edrpou: '40720198' }, 201);
  await admin('POST', '/api/clients', { name: 'Дубль', edrpou: '40720198' }, 409);
  await admin('POST', '/api/clients', { name: 'X', phone: '123' }, 400);

  const points = [];
  for (const [name, lat, lng] of [['Оболонь', 50.5017, 30.4983], ['Позняки', 50.3971, 30.6345], ['Теремки', 50.3672, 30.4545]]) {
    points.push(await admin('POST', '/api/points', { clientId: c.id, name, city: 'Київ', address: 'вул. Тестова, 1', latitude: lat, longitude: lng }, 201));
  }
  const lonelyPoint = await admin('POST', '/api/points', { clientId: c.id, name: 'Бровари', city: 'Бровари', address: 'вул. Київська, 2', latitude: 50.51, longitude: 30.79 }, 201);

  // Without coordinates the server looks the address up; with the geocoder off it asks for them by hand
  await admin('POST', '/api/points', { clientId: c.id, name: 'Без координат', city: 'Київ', address: 'вул. Тестова, 5' }, 400);
  await admin('POST', '/api/points', { clientId: c.id, name: 'Лише широта', city: 'Київ', address: 'вул. Тестова, 5', latitude: 50.4 }, 400);

  const vehicle = await admin('POST', '/api/vehicles', { model: 'Renault Master', licensePlate: 'aa1234bb', type: 'van', capacityKg: 1500, volumeM3: 12 }, 201);
  check(vehicle.licensePlate === 'AA1234BB', 'licence plate normalised');

  const driverAuth = { email: 'e2e-driver@cargopulse.local', password: 'Driver12345' };
  const driver = await admin('POST', '/api/users', { ...driverAuth, firstName: 'Олег', lastName: 'Петренко', role: 'driver', driver: { licenseNumber: 'ВХХ123456', licenseExpiry: '2031-05-01' } }, 201);

  const route = await admin('POST', '/api/routes', { name: 'Південь', driverId: driver.id, vehicleId: vehicle.id, pointIds: points.map((p) => p.id) }, 201);
  check(route.points.length === 3 && route.distanceKm > 0, 'route distance calculated');
  check(route.durationMin > 0 && route.distanceSource === 'haversine' && route.straightDistanceKm === route.distanceKm, 'route driving time and distance source stored');
  const legsSum = route.points.reduce((sum, p) => sum + p.legDistanceKm, 0) + route.returnLeg.distanceKm;
  check(Math.abs(legsSum - route.distanceKm) < 0.05, 'route legs add up to the route length');

  // Order optimisation: a zigzag order is compared with nearest neighbour, 2-opt, Or-opt and the exact optimum
  const zigzag = [points[2].id, points[0].id, points[1].id];
  const opt = await admin('POST', '/api/routes/optimize', { pointIds: zigzag }, 200);
  const methods = opt.results.map((r) => r.method).join();
  check(methods === 'current,nearest_neighbour,two_opt,two_opt_or_opt,exact', 'all optimisation methods compared');
  const exactResult = opt.results.find((r) => r.method === 'exact');
  check(opt.results.every((r) => r.distanceKm >= exactResult.distanceKm - 0.01), 'no method beats the exact optimum');
  check(opt.best.distanceKm <= opt.results[0].distanceKm && [...opt.best.pointIds].sort().join() === [...zigzag].map(String).sort().join(), 'best order is a permutation and not longer');
  await admin('POST', '/api/routes/optimize', { pointIds: [points[0].id, points[0].id] }, 400);
  await admin('POST', '/api/routes', { name: 'Дубль', pointIds: [points[0].id] }, 409);

  const date = '2030-01-15';
  const orders = [];
  for (const p of [points[2], points[0], points[1]]) {
    orders.push(await admin('POST', '/api/orders', { clientId: c.id, pointId: p.id, weightKg: 300, volumeM3: 2, places: 4, plannedDate: date }, 201));
  }
  await admin('POST', '/api/orders', { clientId: c.id, pointId: lonelyPoint.id, weightKg: 10, volumeM3: 1, plannedDate: date }, 201);

  const gen = await admin('POST', '/api/trips/generate', { date, departureTime: '08:30' }, 201);
  check(gen.trips.length === 1 && gen.trips[0].ordersAdded === 3 && gen.unassignedOrders === 1, 'trip generated, unassigned reported');
  const again = await admin('POST', '/api/trips/generate', { date }, 201);
  check(again.trips.length === 0, 'second generation does not duplicate');

  const tripId = gen.trips[0].tripId;
  const trip = await admin('GET', `/api/trips/${tripId}`);
  check(trip.orders.map((o) => o.pointName).join() === 'Оболонь,Позняки,Теремки', 'stops ordered by route');
  const arrivals = trip.orders.map((o) => Date.parse(o.plannedArrivalAt));
  check(
    arrivals.every((t, i) => i === 0 || t > arrivals[i - 1]) && arrivals[0] > Date.parse(trip.departureAt) && Date.parse(trip.plannedReturnAt) > arrivals[2],
    'planned arrival times grow along the route'
  );
  check(Date.parse(trip.orders[1].plannedArrivalAt) - arrivals[0] === (trip.orders[1].legDurationMin + 15) * 60000, 'arrival includes driving and unloading time');

  check(gen.trips[0].documentsGenerated === true, 'documents generated together with the trip');

  const drv = client();
  await drv('POST', '/api/auth/login', driverAuth);
  await drv('GET', '/api/clients', null, 403);
  await drv('POST', '/api/routes/optimize', { pointIds: [points[0].id, points[1].id] }, 403);
  const assigned = await drv('GET', '/api/notifications');
  check(assigned.items.some((n) => n.type === 'trip_assigned'), 'driver notified about the new trip');
  const assignedNote = assigned.items.find((n) => n.type === 'trip_assigned');
  check(
    String(assignedNote?.params?.tripId) === String(tripId) && assignedNote.params.ordersAdded === 3 && assignedNote.params.created === true,
    'notification keeps event data for any interface language'
  );
  check((await drv('GET', `/api/trips/${tripId}/documents`)).length === 4, 'trip documents exist right after generation');

  // Two-factor authentication: setup, confirmation, two-step login, disabling
  const setup = await drv('POST', '/api/auth/2fa/setup', null, 200);
  check(typeof setup.secret === 'string' && setup.qr.startsWith('data:image/png;base64,'), '2FA setup returns secret and QR code');
  await drv('POST', '/api/auth/2fa/enable', { code: '000000' }, 400);
  await freshTotpStep();
  const enabled = await drv('POST', '/api/auth/2fa/enable', { code: totpCode(setup.secret, -1) }, 200);
  check(enabled.user.twoFactorEnabled === true, '2FA enabled after a correct code');
  const mfaLogin = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(driverAuth) });
  const mfaBody = await mfaLogin.json();
  check(mfaBody.mfaRequired === true && !mfaBody.user && mfaLogin.headers.getSetCookie().length === 0, 'password alone gives no session when 2FA is on');
  const asAccess = await fetch(`${BASE}/api/auth/me`, { headers: { authorization: `Bearer ${mfaBody.mfaToken}` } });
  check(asAccess.status === 401, 'intermediate 2FA token is not an access token');
  const drv2 = client();
  await drv2('POST', '/api/auth/2fa/verify', { mfaToken: mfaBody.mfaToken, code: '123456' }, 401);
  await drv2('POST', '/api/auth/2fa/verify', { mfaToken: mfaBody.mfaToken, code: totpCode(setup.secret, -1) }, 401);
  check(true, 'code already used to enable 2FA is refused at login');
  const verified = await drv2('POST', '/api/auth/2fa/verify', { mfaToken: mfaBody.mfaToken, code: totpCode(setup.secret, 0) }, 200);
  check(verified.user?.email === driverAuth.email, 'session opened after a correct code');
  await drv2('GET', '/api/auth/me', null, 200);
  await drv('POST', '/api/auth/2fa/disable', { code: totpCode(setup.secret, 0) }, 400);
  const disabled = await drv('POST', '/api/auth/2fa/disable', { code: totpCode(setup.secret, 1) }, 200);
  check(disabled.user.twoFactorEnabled === false, '2FA disabled with a correct code');

  // Second factor by e-mail: confirmation code, two-step login, resend limit, disabling with the password
  const emailSetup = await drv('POST', '/api/auth/2fa/email/setup', null, 200);
  check(emailSetup.email.startsWith('e*') && emailSetup.email.endsWith('@cargopulse.local'), 'address is masked in the answer');
  const enableCode = await lastMailCode(driverAuth.email);
  await drv('POST', '/api/auth/2fa/email/enable', { code: enableCode === '000000' ? '111111' : '000000' }, 400);
  const emailOn = await drv('POST', '/api/auth/2fa/email/enable', { code: enableCode }, 200);
  check(emailOn.user.twoFactorMethod === 'email', 'e-mail 2FA enabled with the code from the letter');
  const emailLogin = await (await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(driverAuth) })).json();
  check(emailLogin.mfaRequired === true && emailLogin.method === 'email', 'login asks for the e-mail code');
  const loginCode = await lastMailCode(driverAuth.email);
  check(loginCode && loginCode !== enableCode, 'a new code is sent at login');
  const drv3 = client();
  await drv3('POST', '/api/auth/2fa/email/resend', { mfaToken: emailLogin.mfaToken }, 429);
  await drv3('POST', '/api/auth/2fa/verify', { mfaToken: emailLogin.mfaToken, code: loginCode === '000000' ? '111111' : '000000' }, 401);
  const emailVerified = await drv3('POST', '/api/auth/2fa/verify', { mfaToken: emailLogin.mfaToken, code: loginCode }, 200);
  check(emailVerified.user?.email === driverAuth.email, 'session opened with the e-mail code');
  await drv3('POST', '/api/auth/2fa/verify', { mfaToken: emailLogin.mfaToken, code: loginCode }, 401);
  // Both methods together: the app code is asked first, an e-mail code is sent only on request
  const both = await drv('POST', '/api/auth/2fa/setup', null, 200);
  await freshTotpStep();
  const bothOn = await drv('POST', '/api/auth/2fa/enable', { code: totpCode(both.secret, -1) }, 200);
  check(bothOn.user.twoFactorMethods.join() === 'totp,email', 'authenticator app enabled next to e-mail codes');
  const letters = async () => (await readdir(`${STORAGE_DIR}/mail`)).filter((f) => f.endsWith(`${driverAuth.email}.eml`)).length;
  const before = await letters();
  const bothLogin = await (await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(driverAuth) })).json();
  check(bothLogin.method === 'totp' && bothLogin.methods.join() === 'totp,email' && bothLogin.email?.startsWith('e*'), 'login offers the app code and e-mail as an option');
  check((await letters()) === before, 'no letter is sent while the app can be used');
  const drv4 = client();
  const verifiedByApp = await drv4('POST', '/api/auth/2fa/verify', { mfaToken: bothLogin.mfaToken, code: totpCode(both.secret, 0) }, 200);
  check(verifiedByApp.user?.email === driverAuth.email, 'session opened with the app code');
  const bothLogin2 = await (await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(driverAuth) })).json();
  const drv5 = client();
  await drv5('POST', '/api/auth/2fa/email/resend', { mfaToken: bothLogin2.mfaToken }, 200);
  const requestedCode = await lastMailCode(driverAuth.email);
  const verifiedByMail = await drv5('POST', '/api/auth/2fa/verify', { mfaToken: bothLogin2.mfaToken, code: requestedCode }, 200);
  check(verifiedByMail.user?.email === driverAuth.email, 'session opened with an e-mail code requested instead of the app');
  const appOff = await drv('POST', '/api/auth/2fa/disable', { code: totpCode(both.secret, 1) }, 200);
  check(appOff.user.twoFactorMethods.join() === 'email', 'app disabled, e-mail codes stay on');
  await drv('POST', '/api/auth/2fa/email/disable', { password: 'wrong-password' }, 400);
  const emailOff = await drv('POST', '/api/auth/2fa/email/disable', { password: driverAuth.password }, 200);
  check(emailOff.user.twoFactorEnabled === false, 'e-mail 2FA disabled with the password');

  // The QR code of the authenticator setup is valid for 2 minutes only
  const lateSetup = await drv('POST', '/api/auth/2fa/setup', null, 200);
  check(lateSetup.expiresInSeconds === 120, 'QR code lifetime is returned');
  const db = new pg.Client({ connectionString: e2eUrl });
  await db.connect();
  await db.query(`UPDATE users SET totp_setup_expires_at = now() - interval '1 second' WHERE email = $1`, [driverAuth.email]);
  await db.end();
  await drv('POST', '/api/auth/2fa/enable', { code: generateSync({ secret: lateSetup.secret }) }, 400);
  await drv('POST', '/api/auth/2fa/enable', { code: generateSync({ secret: lateSetup.secret }) }, 400);
  check((await drv('GET', '/api/auth/me')).user.twoFactorEnabled === false, 'expired QR code can not enable 2FA');

  // Own password change keeps the current session and ends the others
  const newPassword = 'Driver67890';
  await drv('POST', '/api/auth/password', { currentPassword: 'wrong-password', newPassword }, 400);
  await drv('POST', '/api/auth/password', { currentPassword: driverAuth.password, newPassword }, 200);
  await drv2('POST', '/api/auth/refresh', null, 401);
  await drv('GET', '/api/auth/me', null, 200);
  driverAuth.password = newPassword;
  // Telegram bot: the driver links the chat from the profile and works with the trip from Telegram
  const CHAT = 5550001;
  const link = await drv('POST', '/api/telegram/link');
  const startToken = /cp_e2e_bot\?start=([\w-]+)$/.exec(link.url)?.[1];
  check(Boolean(startToken) && startToken.length === 32, 'one-time Telegram link created');
  check(textOf(await tgText(CHAT, '/start wrong-token')).includes('недійсне'), 'bot refuses an unknown link');
  check(textOf(await tgText(CHAT, '🚚 Мій рейс')).includes('Профіль'), 'bot asks an unlinked chat to link first');
  check(textOf(await tgText(CHAT, `/start ${startToken}`)).includes('Чат під’єднано'), 'chat linked by the deep link');
  check((await drv('GET', '/api/telegram')).linked === true, 'profile shows the linked chat');
  check(textOf(await tgText(CHAT + 1, `/start ${startToken}`)).includes('недійсне'), 'link works only once');
  const card = (await tgText(CHAT, '🚚 Мій рейс')).find((m) => m.method === 'sendMessage');
  check(
    card?.text.includes(`Рейс №${tripId}`) && card.text.includes('Оболонь') && card.reply_markup.inline_keyboard[0][0].callback_data === `start:${tripId}`,
    'bot shows the planned trip with a start button'
  );
  const started = await tgButton(CHAT, `start:${tripId}`);
  check(
    started.some((m) => m.method === 'answerCallbackQuery' && m.text?.includes('розпочато')) && started.some((m) => m.method === 'editMessageText' && m.text.includes('в дорозі')),
    'trip started from Telegram'
  );
  check((await admin('GET', `/api/trips/${tripId}`)).status === 'in_progress', 'trip status changed by the bot');

  // Wartime risks: power outage at the planned arrival, and a manual air-raid alert in the region of the stops
  check(points[0].region === 'м. Київ' && lonelyPoint.region === 'Київська область', 'region of a point taken from the city');
  await admin('PATCH', `/api/points/${points[0].id}`, { outageGroup: '7.1' }, 400);
  await admin('PATCH', `/api/points/${points[0].id}`, { outageGroup: '3.1' });
  const stopOf = (t) => t.orders.find((o) => String(o.pointId) === String(points[0].id));
  const arrivalHour = Number(
    new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Kyiv', hour: '2-digit', hourCycle: 'h23' }).format(new Date(stopOf(trip).plannedArrivalAt))
  );
  await drv('PUT', '/api/outages', { date, group: '3.1', hours: [arrivalHour] }, 403);
  await admin('PUT', '/api/outages', { date, group: '3.1', hours: [25] }, 400);
  const schedule = await admin('PUT', '/api/outages', { date, group: '3.1', hours: [arrivalHour, arrivalHour] });
  check(schedule.groups.length === 12 && schedule.groups.find((g) => g.group === '3.1').points === 1, 'outage schedule saved by group');
  const withOutage = await drv('GET', `/api/trips/${tripId}`);
  check(
    stopOf(withOutage).outageAtArrival === true && stopOf(withOutage).outagePeriods[0].from === arrivalHour && withOutage.orders.filter((o) => o.outageAtArrival).length === 1,
    'stop warned about power outage at the planned arrival'
  );
  const copied = await admin('POST', '/api/outages/copy', { from: date, to: '2030-01-16' });
  check(copied.groups.find((g) => g.group === '3.1').hours.join() === String(arrivalHour), 'outage schedule copied to another day');

  await admin('POST', '/api/alerts/manual', { region: 'Марс', active: true }, 400);
  await drv('POST', '/api/alerts/manual', { region: 'м. Київ', active: true }, 403);
  const alertOn = await admin('POST', '/api/alerts/manual', { region: 'м. Київ', active: true });
  check(alertOn.mode === 'demo' && alertOn.active.some((a) => a.region === 'м. Київ'), 'alert switched on by hand in demo mode');
  check((await drv('GET', `/api/trips/${tripId}`)).orders.every((o) => o.alertActive === true), 'stops in the alert region marked');
  const alertNote = (await drv('GET', '/api/notifications')).items.find((n) => n.type === 'air_alert');
  check(
    alertNote?.params?.region === 'м. Київ' && alertNote.params.active === true && String(alertNote.params.tripId) === String(tripId),
    'driver on the trip notified about the alert'
  );
  const alertOff = await admin('POST', '/api/alerts/manual', { region: 'м. Київ', active: false });
  check(alertOff.active.length === 0 && alertOff.history[0].region === 'м. Київ' && alertOff.history[0].endedAt, 'alert ended and kept in history');
  check((await drv('GET', `/api/trips/${tripId}`)).orders.every((o) => o.alertActive === false), 'stop marks removed after the alert');
  await drv('PATCH', `/api/orders/${orders[0].id}/status`, { status: 'delivered' });
  const delayed = await tgButton(CHAT, `delay:${orders[1].id}`);
  check(delayed.some((m) => m.method === 'answerCallbackQuery' && m.text?.includes('затримка')), 'delay reported from Telegram');
  check((await admin('GET', `/api/orders/${orders[1].id}`)).status === 'delayed', 'order delayed by the bot');
  check(textOf(await tgButton(CHAT + 1, `deliver:${orders[1].id}`)).includes('не під’єднано'), 'buttons of an unlinked chat are refused');

  const docs = await admin('POST', `/api/trips/${tripId}/documents`, null, 201);
  check(docs.length === 4 && docs.filter((d) => d.type === 'waybill').length === 3, 'trip sheet and 3 waybills generated');
  const pdf = await fetch(`${BASE}/api/documents/${docs[0].id}/file`, { headers: { cookie: '' } });
  check(pdf.status === 401, 'document file requires login');
  const driverDocs = await drv('GET', `/api/trips/${tripId}/documents`);
  check(driverDocs.length === 4, 'driver sees documents of own trip');
  await drv('POST', `/api/trips/${tripId}/documents`, null, 403);

  const photo = await sharp({ create: { width: 800, height: 1100, channels: 3, background: '#ffffff' } }).png().toBuffer();
  const form = new FormData();
  form.append('photo', new Blob([photo], { type: 'image/png' }), 'ttn.png');
  const proof = await drv('POST', `/api/orders/${orders[2].id}/proofs`, form, 201);
  check(proof.status === 'needs_review', 'photo without AI goes to manual review');
  check(JSON.stringify(proof.aiResult?.issues) === '["ai_unavailable"]', 'AI problems are stored as codes');
  const bad = new FormData();
  bad.append('photo', new Blob(['not an image'], { type: 'text/plain' }), 'x.txt');
  await drv('POST', `/api/orders/${orders[2].id}/proofs`, bad, 400);

  const adminNotes = await admin('GET', '/api/notifications');
  check(adminNotes.items.some((n) => n.type === 'proof_review') && adminNotes.unread > 0, 'manager notified about photo');
  const reviewNote = adminNotes.items.find((n) => n.type === 'proof_review');
  check(reviewNote?.params?.issues?.[0] === 'ai_unavailable' && reviewNote.params.number === orders[2].number, 'review notification carries the order and issue codes');
  const queue = await admin('GET', '/api/proofs?status=needs_review');
  check(queue.length === 1, 'review queue contains the photo');
  await drv('PATCH', `/api/proofs/${proof.id}`, { decision: 'approved' }, 403);
  const reviewed = await admin('PATCH', `/api/proofs/${proof.id}`, { decision: 'approved', comment: 'Печатку видно' });
  check(reviewed.status === 'approved' && reviewed.orderStatus === 'delivered', 'approved photo delivers the order');
  const driverNotes = await drv('GET', '/api/notifications');
  check(driverNotes.items.some((n) => n.type === 'proof_approved'), 'driver notified about decision');
  await admin('PATCH', '/api/notifications/read-all', null, 204);
  check((await admin('GET', '/api/notifications')).unread === 0, 'all notifications marked read');

  check(
    telegram.sent.some((m) => m.method === 'sendMessage' && String(m.chat_id) === String(CHAT) && m.text.includes('Фото ТТН') && m.text.includes('підтверджено')),
    'driver notified in Telegram about the photo decision'
  );
  // Photo of a waybill sent to the bot goes through the same checks as from the web
  check(textOf(await tgButton(CHAT, `photo:${orders[0].id}`)).includes(orders[0].number), 'bot asks for the waybill photo');
  const photoAnswer = textOf(
    await tgSend({ message: { message_id: 2, chat: { id: CHAT, type: 'private' }, photo: [{ file_id: 'small', width: 90, height: 120 }, { file_id: 'big', width: 600, height: 800 }] } })
  );
  check(photoAnswer.includes('отримано'), 'waybill photo accepted from Telegram');
  check((await admin('GET', `/api/orders/${orders[0].id}/proofs`)).length === 1, 'photo from Telegram stored as a proof');

  const done = await drv('PATCH', `/api/trips/${tripId}/status`, { status: 'completed' });
  check(done.orders.filter((o) => o.status === 'delayed').length === 1, 'undelivered orders become delayed');
  check(done.startedAt && done.finishedAt && Date.parse(done.finishedAt) >= Date.parse(done.startedAt) && done.alertMinutes >= 0, 'trip start, end and time under alerts recorded');

  const history = (await admin('GET', `/api/orders/${orders[0].id}`)).history.map((h) => h.toStatus).join('>');
  check(history === 'new>planned>in_transit>delivered', `status history ${history}`);

  const q = `from=${date}&to=${date}`;
  const summary = await admin('GET', `/api/reports/summary?${q}`);
  check(summary.ordersTotal === 4 && summary.delivered === 2 && summary.tripsCompleted === 1, 'summary report');
  await admin('GET', '/api/reports/summary?from=2030-02-01&to=2030-01-01', null, 400);
  await drv('GET', `/api/reports/summary?${q}`, null, 403);
  const xlsx = await admin('GET', `/api/reports/export?${q}&format=xlsx`);
  check(typeof xlsx === 'string' && xlsx.length > 1000, 'Excel export produced');

  await admin('DELETE', `/api/clients/${c.id}`, null, 409);

  // Dispatcher page: key figures, problems to act on and today's trips (the scenario trip is in 2030)
  const dash = await admin('GET', '/api/dashboard');
  check(
    dash.kpis && typeof dash.kpis.tripsToday === 'number' && Array.isArray(dash.trips) && dash.attention?.proofs?.total >= 0,
    'dashboard returns figures, problems and trips'
  );
  check(dash.risks?.alertsMode === 'demo' && Array.isArray(dash.risks.alerts) && Array.isArray(dash.risks.outageStops), 'dashboard shows alerts and outages');
  await drv('GET', '/api/dashboard', null, 403);

  // Driver licence: an expired date is refused; a driver whose licence has expired gets no trips and can't start one
  const expired = { licenseNumber: 'ВХХ654321', licenseExpiry: '2020-01-01' };
  await admin('POST', '/api/users', { email: 'e2e-old@cargopulse.local', password: 'Driver12345', firstName: 'Петро', lastName: 'Старий', role: 'driver', driver: expired }, 400);
  await admin('PATCH', `/api/users/${driver.id}`, { driver: { licenseExpiry: '2020-01-01' } }, 400);
  const licenceDb = new pg.Client({ connectionString: e2eUrl });
  await licenceDb.connect();
  const setExpiry = (d) => licenceDb.query('UPDATE driver_profiles SET license_expiry = $2 WHERE user_id = $1', [driver.id, d]);
  await setExpiry('2020-01-01');
  await admin('PATCH', `/api/users/${driver.id}`, { phone: '+380671112233' });
  await admin('PATCH', `/api/routes/${route.id}`, { driverId: driver.id }, 400);
  const laterDate = '2030-02-10';
  await admin('POST', '/api/orders', { clientId: c.id, pointId: points[0].id, weightKg: 10, volumeM3: 1, plannedDate: laterDate }, 201);
  const blocked = await admin('POST', '/api/trips/generate', { date: laterDate }, 201);
  check(blocked.trips.length === 0 && blocked.driverUnavailableRoutes.includes('Південь'), 'driver with an expired licence gets no trips');
  await setExpiry('2031-06-30');
  const laterTrip = (await admin('POST', '/api/trips/generate', { date: laterDate }, 201)).trips[0];
  await setExpiry('2020-01-01');
  await drv('PATCH', `/api/trips/${laterTrip.tripId}/status`, { status: 'in_progress' }, 400);
  check((await admin('GET', `/api/trips/${laterTrip.tripId}`)).status === 'planned', 'trip is not started with an expired licence');
  await setExpiry('2031-06-30');
  await licenceDb.end();

  // One Telegram chat works with one account: linking it to another account moves it there
  const adminLink = /start=([\w-]+)$/.exec((await admin('POST', '/api/telegram/link')).url)[1];
  check(textOf(await tgText(CHAT, `/start ${adminLink}`)).includes(driverAuth.email), 'chat moved to another account names the previous one');
  check((await drv('GET', '/api/telegram')).linked === false && (await admin('GET', '/api/telegram')).linked === true, 'chat belongs to the new account only');
  const backLink = /start=([\w-]+)$/.exec((await drv('POST', '/api/telegram/link')).url)[1];
  await tgText(CHAT, `/start ${backLink}`);
  check((await drv('GET', '/api/telegram')).linked === true && (await admin('GET', '/api/telegram')).linked === false, 'chat moved back to the driver');

  // Staff: the administrator adds managers; a manager manages drivers only; nobody grants the admin role
  const managerAuth = { email: 'e2e-manager@cargopulse.local', password: 'Manager12345' };
  const manager = await admin('POST', '/api/users', { ...managerAuth, firstName: 'Ірина', lastName: 'Тестова', role: 'manager' }, 201);
  check(manager.role === 'manager', 'administrator adds a manager');
  await admin('POST', '/api/users', { email: 'x-admin@cargopulse.local', password: 'Admin123456', firstName: 'Зайвий', lastName: 'Адмін', role: 'admin' }, 400);
  const mgr = client();
  await mgr('POST', '/api/auth/login', managerAuth);
  await mgr('POST', '/api/users', { email: 'x-manager@cargopulse.local', password: 'Manager12345', firstName: 'Інший', lastName: 'Менеджер', role: 'manager' }, 403);
  check((await mgr('GET', '/api/users?role=manager')).total === 0, 'manager does not see other managers');
  await mgr('PATCH', `/api/users/${manager.id}`, { isActive: false }, 400);
  await admin('PATCH', `/api/users/${manager.id}`, { isActive: false });
  await client()('POST', '/api/auth/login', managerAuth, 401);

  const unlinked = await drv('DELETE', '/api/telegram/link');
  check(unlinked.linked === false, 'Telegram chat unlinked from the profile');
  check(textOf(await tgText(CHAT, '/trip')).includes('Профіль'), 'unlinked chat no longer works with trips');
}

let server;
try {
  await new Promise((r) => fakeTelegram.listen(4101, '127.0.0.1', r));
  await adminQuery(`DROP DATABASE IF EXISTS ${E2E_DB}`);
  await adminQuery(`CREATE DATABASE ${E2E_DB}`);
  await run('npx', ['tsx', 'src/db/migrate.ts']);
  await run('npx', ['tsx', 'src/db/seed.ts']);
  server = spawn('npx', ['tsx', 'src/index.ts'], { env, shell: true, stdio: ['ignore', 'ignore', 'inherit'] });
  await waitForServer();
  await scenario();
} catch (error) {
  failures++;
  console.error(error);
} finally {
  if (server) {
    if (process.platform === 'win32') spawn('taskkill', ['/pid', String(server.pid), '/T', '/F'], { stdio: 'ignore' });
    else server.kill();
    await new Promise((r) => setTimeout(r, 1500));
  }
  await adminQuery(`DROP DATABASE IF EXISTS ${E2E_DB} WITH (FORCE)`).catch(() => {});
  await rm(STORAGE_DIR, { recursive: true, force: true });
  fakeTelegram.close();
  console.log(`\n${passed} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
}
