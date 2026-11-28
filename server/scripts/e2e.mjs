// End-to-end API scenario on a temporary database.
// Creates cargopulse_e2e, applies migrations, starts the API on port 4100, runs the checks and drops the database.
// Usage: npm run test:e2e
import 'dotenv/config';
import { spawn } from 'node:child_process';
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
const env = { ...process.env, DATABASE_URL: e2eUrl, PORT: String(PORT), SEED_ADMIN_EMAIL: ADMIN.email, SEED_ADMIN_PASSWORD: ADMIN.password, GEMINI_API_KEY: '', ROUTING_PROVIDER: 'haversine', SERVICE_MINUTES_PER_STOP: '15', STORAGE_DIR };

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

  const vehicle = await admin('POST', '/api/vehicles', { model: 'Renault Master', licensePlate: 'aa1234bb', type: 'van', capacityKg: 1500, volumeM3: 12 }, 201);
  check(vehicle.licensePlate === 'AA1234BB', 'licence plate normalised');

  const driverAuth = { email: 'e2e-driver@cargopulse.local', password: 'Driver12345' };
  const driver = await admin('POST', '/api/users', { ...driverAuth, firstName: 'Олег', lastName: 'Петренко', role: 'driver', driver: { licenseNumber: 'ВХХ123456', licenseExpiry: '2029-05-01' } }, 201);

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
  const enabled = await drv('POST', '/api/auth/2fa/enable', { code: generateSync({ secret: setup.secret }) }, 200);
  check(enabled.user.twoFactorEnabled === true, '2FA enabled after a correct code');
  const mfaLogin = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(driverAuth) });
  const mfaBody = await mfaLogin.json();
  check(mfaBody.mfaRequired === true && !mfaBody.user && mfaLogin.headers.getSetCookie().length === 0, 'password alone gives no session when 2FA is on');
  const asAccess = await fetch(`${BASE}/api/auth/me`, { headers: { authorization: `Bearer ${mfaBody.mfaToken}` } });
  check(asAccess.status === 401, 'intermediate 2FA token is not an access token');
  const drv2 = client();
  await drv2('POST', '/api/auth/2fa/verify', { mfaToken: mfaBody.mfaToken, code: '123456' }, 401);
  const verified = await drv2('POST', '/api/auth/2fa/verify', { mfaToken: mfaBody.mfaToken, code: generateSync({ secret: setup.secret }) }, 200);
  check(verified.user?.email === driverAuth.email, 'session opened after a correct code');
  await drv2('GET', '/api/auth/me', null, 200);
  const disabled = await drv('POST', '/api/auth/2fa/disable', { code: generateSync({ secret: setup.secret }) }, 200);
  check(disabled.user.twoFactorEnabled === false, '2FA disabled with a correct code');

  // Second factor by e-mail: confirmation code, two-step login, resend limit, disabling with the password
  const emailSetup = await drv('POST', '/api/auth/2fa/email/setup', null, 200);
  check(emailSetup.email.startsWith('e*') && emailSetup.email.endsWith('@cargopulse.local'), 'address is masked in the answer');
  const enableCode = await lastMailCode(driverAuth.email);
  await drv('POST', '/api/auth/2fa/email/enable', { code: enableCode === '000000' ? '111111' : '000000' }, 400);
  const emailOn = await drv('POST', '/api/auth/2fa/email/enable', { code: enableCode }, 200);
  check(emailOn.user.twoFactorMethod === 'email', 'e-mail 2FA enabled with the code from the letter');
  await drv('POST', '/api/auth/2fa/setup', null, 400);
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
  await drv('PATCH', `/api/trips/${tripId}/status`, { status: 'in_progress' });
  await drv('PATCH', `/api/orders/${orders[0].id}/status`, { status: 'delivered' });
  await drv('PATCH', `/api/orders/${orders[1].id}/status`, { status: 'delayed' });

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

  const done = await drv('PATCH', `/api/trips/${tripId}/status`, { status: 'completed' });
  check(done.orders.filter((o) => o.status === 'delayed').length === 1, 'undelivered orders become delayed');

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
  await drv('GET', '/api/dashboard', null, 403);
}

let server;
try {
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
  console.log(`\n${passed} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
}
