// Demo data for the defence: a small logistics company in Kyiv with three months of history.
//
// Usage: npm run db:demo -- --reset
//   --reset  removes all business data and non-admin users first (admins are kept)
//
// What is created:
//   - clients with delivery points at real Kyiv addresses, vehicles, drivers and a manager;
//   - four regular routes whose point order is optimised (road distances from OSRM);
//   - completed trips and delivered/delayed/cancelled orders for the last DAYS days;
//   - today's trips (some in progress, with waybill photos, one waiting for review);
//   - tomorrow's new orders, so trips can be generated live during the demo;
//   - air-raid alerts in Kyiv and the region over the period, and the power outage schedule for today and tomorrow.
// Drivers and the manager get the password from DEMO_DRIVER_PASSWORD.
import 'dotenv/config';
import { launch } from 'puppeteer';
import { env } from '../src/config/env.js';
import { pool, query } from '../src/db/pool.js';
import { haversineKm } from '../src/lib/geo.js';
import { distanceMatrix } from '../src/lib/routing.js';
import { issuesText } from '../src/lib/vision.js';
import { storage } from '../src/lib/storage.js';
import type { UserRole } from '../src/lib/tokens.js';
import { changeOrderStatus } from '../src/modules/orders/orders.service.js';
import { depot, optimizeOrder, recalcRoute } from '../src/modules/routes/routes.service.js';
import { changeTripStatus, generateTrips } from '../src/modules/trips/trips.service.js';
import bcrypt from 'bcrypt';

const DAYS = 90;
const OUTAGE_GROUPS = ['1', '2', '3', '4', '5', '6'].flatMap((q) => [`${q}.1`, `${q}.2`]);
const reset = process.argv.includes('--reset');
type Actor = { id: string; role: UserRole };

/** Seeded generator (mulberry32), so the demo looks the same after every reset */
let seed = 20261121;
function rnd() {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const between = (a: number, b: number) => a + rnd() * (b - a);
const int = (a: number, b: number) => Math.floor(between(a, b + 1));
const pick = <T>(xs: T[]) => xs[Math.floor(rnd() * xs.length)];
const round2 = (n: number) => Math.round(n * 100) / 100;

/** Calendar date in Kyiv, shifted by `offset` days: "YYYY-MM-DD" */
function kyivDate(offset = 0) {
  const d = new Date(Date.now() + offset * 86_400_000);
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Kyiv' }).format(d);
}

// Fictional companies; addresses are real Kyiv streets with approximate coordinates
const CLIENTS: { name: string; edrpou: string; phone: string; email: string; points: [string, string, number, number][] }[] = [
  {
    name: 'ТОВ «Хлібний двір»',
    edrpou: '41837265',
    phone: '+380442345671',
    email: 'zakaz@khlibnyi-dvir.example',
    points: [
      ['Пекарня-магазин Оболонь', 'просп. Оболонський, 21', 50.512, 30.4985],
      ['Кафе Поділ', 'вул. Сагайдачного, 25', 50.4655, 30.518],
      ['Магазин Позняки', 'просп. Петра Григоренка, 22', 50.396, 30.634],
    ],
  },
  {
    name: 'ТОВ «Фреш Маркет»',
    edrpou: '43920184',
    phone: '+380443218890',
    email: 'logistics@freshmarket.example',
    points: [
      ['Супермаркет Мінський', 'вул. Героїв Полку Азов, 24', 50.5045, 30.504],
      ['Супермаркет Лісовий', 'вул. Миколи Закревського, 47', 50.521, 30.62],
      ['Супермаркет Борщагівка', 'вул. Якуба Коласа, 15', 50.44, 30.372],
      ['Супермаркет Голосіїв', 'просп. Голосіївський, 70', 50.394, 30.507],
    ],
  },
  {
    name: 'ТОВ «Аптека Здоров’я Плюс»',
    edrpou: '39102847',
    phone: '+380445550123',
    email: 'supply@zdorovya-plus.example',
    points: [
      ['Аптека Куренівка', 'вул. Кирилівська, 82', 50.478, 30.48],
      ['Аптека Березняки', 'вул. Березняківська, 29', 50.428, 30.605],
      ['Аптека Печерськ', 'бульв. Лесі Українки, 26', 50.429, 30.539],
    ],
  },
  {
    name: 'ТОВ «БудМайстер»',
    edrpou: '40211938',
    phone: '+380447771020',
    email: 'order@budmaister.example',
    points: [
      ['Будмаркет Академмістечко', 'просп. Перемоги, 136', 50.465, 30.352],
      ['Будмаркет Дарниця', 'просп. Миру, 19', 50.458, 30.626],
      ['Склад Теремки', 'вул. Академіка Глушкова, 13', 50.38, 30.45],
    ],
  },
  {
    name: 'ТОВ «Кава і Ко»',
    edrpou: '44518302',
    phone: '+380443330707',
    email: 'hello@kava-co.example',
    points: [
      ['Кав’ярня Хрещатик', 'вул. Хрещатик, 15', 50.448, 30.522],
      ['Кав’ярня Лук’янівка', 'вул. Січових Стрільців, 37', 50.456, 30.499],
      ['Кав’ярня Соломʼянка', 'просп. Любомира Гузара, 46', 50.43, 30.414],
    ],
  },
  {
    name: 'ТОВ «Електросвіт»',
    edrpou: '38704155',
    phone: '+380446660404',
    email: 'b2b@elektrosvit.example',
    points: [
      ['Магазин Петрівка', 'просп. Степана Бандери, 34', 50.489, 30.493],
      ['Магазин Лівобережна', 'просп. Броварський, 17', 50.46, 30.6],
      ['Магазин Олімпійська', 'вул. Велика Васильківська, 72', 50.424, 30.519],
      ['Магазин Шулявка', 'просп. Берестейський, 67', 50.456, 30.417],
    ],
  },
  {
    name: 'ТОВ «Зелена Ферма»',
    edrpou: '42690317',
    phone: '+380449990011',
    email: 'orders@zelena-ferma.example',
    points: [
      ['Еко-лавка Рибальський', 'вул. Електриків, 26', 50.487, 30.529],
      ['Еко-лавка Осокорки', 'вул. Ахматової, 13', 50.406, 30.62],
      ['Еко-лавка Святошин', 'бульв. Кольцова, 14', 50.46, 30.36],
      ['Еко-лавка Деміївка', 'вул. Антоновича, 176', 50.421, 30.506],
    ],
  },
];

// Points outside the city that belong to no route: generation reports them as unassigned
const OUTSIDE: [number, string, string, string, number, number][] = [
  [1, 'Склад Бровари', 'Бровари', 'вул. Київська, 239', 50.512, 30.79],
  [3, 'Будмаркет Ірпінь', 'Ірпінь', 'вул. Університетська, 2', 50.5175, 30.245],
];

const ROUTES: { name: string; area: (lat: number, lng: number) => boolean }[] = [
  { name: 'Київ — Північ', area: (lat, lng) => lat > 50.465 && lng < 30.56 },
  { name: 'Київ — Лівий берег', area: (_lat, lng) => lng >= 30.56 },
  { name: 'Київ — Захід', area: (lat, lng) => lng < 30.47 && lat <= 50.465 },
  { name: 'Київ — Центр і Голосіїв', area: () => true },
];

const VEHICLES: [string, string, string, string, number, number, number][] = [
  ['Renault Master', 'AA1234BB', 'VF1MA000562874211', 'van', 1500, 12, 84210],
  ['Mercedes-Benz Sprinter', 'AA5678KI', 'WDB9066331S512874', 'van', 1300, 11, 126480],
  ['Iveco Daily', 'KA2045AX', 'ZCFC35A1005921873', 'truck_3_5t', 3500, 18, 67120],
  ['MAN TGL 8.190', 'AI7310BO', 'WMAN01ZZ47Y193842', 'truck_7_5t', 7500, 36, 203550],
  ['Ford Transit Refrigerator', 'AA9087XM', 'WF0XXXTTGXJS40291', 'refrigerator', 1200, 10, 45870],
];

const DRIVERS: [string, string, string, string, string][] = [
  ['Олег', 'Петренко', 'driver@cargopulse.local', 'ВХХ123456', '2029-05-01'],
  ['Андрій', 'Коваленко', 'kovalenko@cargopulse.local', 'КАА482910', '2028-11-15'],
  ['Сергій', 'Бондар', 'bondar@cargopulse.local', 'АІВ771203', '2030-02-20'],
  ['Максим', 'Шевчук', 'shevchuk@cargopulse.local', 'ВСЕ305118', '2027-08-09'],
  ['Ігор', 'Мельник', 'melnyk@cargopulse.local', 'ТТА660274', '2029-12-31'],
];

async function backupAndReset() {
  const { execFileSync } = await import('node:child_process');
  const { existsSync, mkdirSync } = await import('node:fs');
  const pgDump = 'C:/Program Files/PostgreSQL/18/bin/pg_dump.exe';
  if (existsSync(pgDump)) {
    mkdirSync('../../backups', { recursive: true });
    const file = `../../backups/cargopulse-before-demo-${Date.now()}.sql`;
    execFileSync(pgDump, ['--dbname', env.DATABASE_URL, '--file', file, '--no-owner']);
    console.log(`Backup: ${file}`);
  }
  await query(`TRUNCATE notifications, delivery_proofs, documents, order_status_history, orders, trips, route_points, routes,
                delivery_points, clients, vehicles, sessions, air_alerts, power_outages RESTART IDENTITY CASCADE`);
  await query(`DELETE FROM users WHERE role <> 'admin'`);
  await query(`ALTER SEQUENCE order_number_seq RESTART WITH 1000`);
  if (env.STORAGE_DRIVER === 'database') await query('TRUNCATE stored_files');
  if (env.STORAGE_DRIVER === 'local') {
    const { rm } = await import('node:fs/promises');
    for (const dir of ['documents', 'proofs', 'mail']) await rm(`${env.STORAGE_DIR}/${dir}`, { recursive: true, force: true });
  }
}

async function main() {
  if (!reset) {
    const [{ n }] = await query<{ n: number }>('SELECT COUNT(*)::int AS n FROM orders');
    if (n > 0) throw new Error('The database already has orders. Run with --reset to replace them with demo data');
  }
  if (reset) await backupAndReset();

  const [admin] = await query<{ id: string }>(`SELECT id FROM users WHERE role = 'admin' ORDER BY id LIMIT 1`);
  if (!admin) throw new Error('Create the admin first: npm run db:seed');
  const adminActor: Actor = { id: String(admin.id), role: 'admin' };
  const password = process.env.DEMO_DRIVER_PASSWORD;
  if (!password) throw new Error('Set DEMO_DRIVER_PASSWORD in .env');
  const hash = await bcrypt.hash(password, 12);

  // People
  await query(
    `INSERT INTO users (email, phone, password_hash, first_name, last_name, role) VALUES ($1, $2, $3, 'Наталія', 'Гончаренко', 'manager')`,
    ['manager@cargopulse.local', '+380671112233', hash]
  );
  const driverIds: string[] = [];
  for (const [i, [first, last, email, license, expiry]] of DRIVERS.entries()) {
    const [{ id }] = await query<{ id: string }>(
      `INSERT INTO users (email, phone, password_hash, first_name, last_name, role) VALUES ($1, $2, $3, $4, $5, 'driver') RETURNING id`,
      [email, `+38067${String(4000000 + i * 1371).padStart(7, '0')}`, hash, first, last]
    );
    await query('INSERT INTO driver_profiles (user_id, license_number, license_expiry) VALUES ($1, $2, $3)', [id, license, expiry]);
    driverIds.push(String(id));
  }

  const vehicleIds: string[] = [];
  for (const [model, plate, vin, type, capacity, volume, mileage] of VEHICLES) {
    const [{ id }] = await query<{ id: string }>(
      `INSERT INTO vehicles (model, license_plate, vin, type, capacity_kg, volume_m3, mileage_km) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [model, plate, vin, type, capacity, volume, mileage]
    );
    vehicleIds.push(String(id));
  }

  // Clients and points
  const points: { id: string; clientId: string; lat: number; lng: number }[] = [];
  const clientIds: string[] = [];
  for (const c of CLIENTS) {
    const [{ id: clientId }] = await query<{ id: string }>(
      'INSERT INTO clients (name, edrpou, phone, email) VALUES ($1, $2, $3, $4) RETURNING id',
      [c.name, c.edrpou, c.phone, c.email]
    );
    clientIds.push(String(clientId));
    for (const [name, address, lat, lng] of c.points) {
      const [{ id }] = await query<{ id: string }>(
        `INSERT INTO delivery_points (client_id, name, city, address, latitude, longitude, region, outage_group)
         VALUES ($1, $2, 'Київ', $3, $4, $5, 'м. Київ', $6) RETURNING id`,
        [clientId, name, address, lat, lng, OUTAGE_GROUPS[points.length % OUTAGE_GROUPS.length]]
      );
      points.push({ id: String(id), clientId: String(clientId), lat, lng });
    }
  }
  const outside: typeof points = [];
  for (const [clientIndex, name, city, address, lat, lng] of OUTSIDE) {
    const [{ id }] = await query<{ id: string }>(
      `INSERT INTO delivery_points (client_id, name, city, address, latitude, longitude, region) VALUES ($1, $2, $3, $4, $5, $6, 'Київська область') RETURNING id`,
      [clientIds[clientIndex], name, city, address, lat, lng]
    );
    outside.push({ id: String(id), clientId: clientIds[clientIndex], lat, lng });
  }

  // Routes: points grouped by city area, order optimised on road distances
  const left = [...points];
  const routes: { id: string; driverId: string; vehicleId: string; points: typeof points }[] = [];
  for (const [i, r] of ROUTES.entries()) {
    const mine = left.filter((p) => r.area(p.lat, p.lng));
    for (const p of mine) left.splice(left.indexOf(p), 1);
    const optimized = await optimizeOrder(mine.map((p) => Number(p.id)));
    const ordered = optimized.best.pointIds.map((id) => mine.find((p) => p.id === id)!);
    const [{ id }] = await query<{ id: string }>('INSERT INTO routes (name, driver_id, vehicle_id) VALUES ($1, $2, $3) RETURNING id', [
      r.name,
      driverIds[i],
      vehicleIds[i],
    ]);
    await query(
      `INSERT INTO route_points (route_id, point_id, position)
       SELECT $1, point_id, ordinality FROM unnest($2::bigint[]) WITH ORDINALITY AS t(point_id, ordinality)`,
      [id, ordered.map((p) => p.id)]
    );
    await recalcRoute(pool, id);
    routes.push({ id: String(id), driverId: driverIds[i], vehicleId: vehicleIds[i], points: ordered });
    console.log(`${r.name}: ${ordered.length} points, −${optimized.best.savingPercent}% after optimisation (${optimized.source})`);
  }

  // History: one matrix per route, trips use the stops of the day in route order
  const matrices = new Map<string, Awaited<ReturnType<typeof distanceMatrix>>>();
  for (const r of routes) {
    matrices.set(r.id, await distanceMatrix([depot, ...r.points.map((p) => ({ latitude: p.lat, longitude: p.lng }))]));
  }
  const mileage = new Map<string, number>();
  let orderCount = 0;

  for (let offset = -DAYS; offset < 0; offset++) {
    const date = kyivDate(offset);
    const weekday = new Date(`${date}T12:00:00Z`).getUTCDay();
    if (weekday === 0) continue;
    // Business grows slowly over the quarter and is quieter on Saturdays
    const growth = 0.75 + (0.35 * (offset + DAYS)) / DAYS;
    for (const r of routes) {
      const share = (weekday === 6 ? 0.45 : 0.8) * growth;
      const stops = r.points.map((p, i) => ({ p, i: i + 1 })).filter(() => rnd() < share);
      if (stops.length === 0) continue;
      const m = matrices.get(r.id)!;
      const path = [0, ...stops.map((s) => s.i), 0];
      const legs = path.slice(1).map((to, k) => ({ from: path[k], to }));
      const distanceKm = round2(legs.reduce((s, l) => s + m.distanceKm[l.from][l.to], 0));
      const durationMin = Math.round(legs.reduce((s, l) => s + m.durationMin[l.from][l.to], 0));
      const all = [depot, ...r.points.map((p) => ({ latitude: p.lat, longitude: p.lng }))];
      const straightKm = round2(legs.reduce((s, l) => s + haversineKm(all[l.from], all[l.to]), 0));
      const storedLegs = legs.map((l) => ({
        pointId: l.to === 0 ? null : r.points[l.to - 1].id,
        distanceKm: round2(m.distanceKm[l.from][l.to]),
        durationMin: Math.round(m.durationMin[l.from][l.to]),
      }));
      const departure = pick(['08:00', '08:30', '09:00']);
      const [trip] = await query<{ id: string; departure_at: Date }>(
        `INSERT INTO trips (route_id, driver_id, vehicle_id, departure_at, status, distance_km, duration_min, straight_distance_km, distance_source, route_legs, created_at)
         VALUES ($1, $2, $3, ($4::date + $5::time) AT TIME ZONE 'Europe/Kyiv', 'completed', $6, $7, $8, $9, $10, ($4::date - 1 + time '17:00') AT TIME ZONE 'Europe/Kyiv')
         RETURNING id, departure_at`,
        [r.id, r.driverId, r.vehicleId, date, departure, distanceKm, durationMin, straightKm, m.source, JSON.stringify(storedLegs)]
      );
      mileage.set(r.vehicleId, (mileage.get(r.vehicleId) ?? 0) + distanceKm);

      let time = trip.departure_at.getTime();
      for (const [k, s] of stops.entries()) {
        time += storedLegs[k].durationMin * 60_000 + int(0, 12) * 60_000;
        const arrival = new Date(time);
        time += env.SERVICE_MINUTES_PER_STOP * 60_000;
        const roll = rnd();
        // 85 % on time, 8 % delayed then delivered next try, 4 % still delayed, 3 % cancelled before the trip
        const outcome = roll < 0.85 ? 'delivered' : roll < 0.93 ? 'late' : roll < 0.97 ? 'delayed' : 'cancelled';
        const createdAt = new Date(trip.departure_at.getTime() - int(20, 70) * 3_600_000);
        const weight = round2(between(30, 300));
        const status = outcome === 'late' ? 'delivered' : outcome;
        const deliveredAt = outcome === 'delivered' ? arrival : outcome === 'late' ? new Date(arrival.getTime() + int(1, 2) * 86_400_000) : null;
        const [order] = await query<{ id: string }>(
          `INSERT INTO orders (client_id, point_id, trip_id, weight_kg, volume_m3, places, status, planned_date, delivered_at, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
          [
            s.p.clientId,
            s.p.id,
            outcome === 'cancelled' ? null : trip.id,
            weight,
            round2(Math.max(0.1, weight / 160)),
            int(1, 12),
            status,
            date,
            deliveredAt,
            createdAt,
            deliveredAt ?? arrival,
          ]
        );
        orderCount++;
        // [from, to, when, who]: the manager creates, plans and cancels, the driver moves the order on the road
        const history: [string | null, string, Date, string][] = [[null, 'new', createdAt, admin.id]];
        if (outcome === 'cancelled') {
          history.push(['new', 'cancelled', new Date(createdAt.getTime() + 3_600_000), admin.id]);
        } else {
          history.push(['new', 'planned', new Date(trip.departure_at.getTime() - 15 * 3_600_000), admin.id]);
          history.push(['planned', 'in_transit', trip.departure_at, r.driverId]);
          if (outcome === 'delivered') history.push(['in_transit', 'delivered', arrival, r.driverId]);
          else {
            history.push(['in_transit', 'delayed', arrival, r.driverId]);
            if (outcome === 'late') history.push(['delayed', 'delivered', deliveredAt!, r.driverId]);
          }
        }
        await query(
          `INSERT INTO order_status_history (order_id, from_status, to_status, changed_at, changed_by)
           SELECT $1, f::order_status, t::order_status, at, who
           FROM unnest($2::text[], $3::text[], $4::timestamptz[], $5::bigint[]) AS h(f, t, at, who)`,
          [order.id, history.map((h) => h[0]), history.map((h) => h[1]), history.map((h) => h[2]), history.map((h) => h[3])]
        );
      }
    }
  }
  for (const [vehicleId, km] of mileage) await query('UPDATE vehicles SET mileage_km = mileage_km + $2 WHERE id = $1', [vehicleId, Math.round(km)]);
  // Finished trips get their actual start and end: departure, driving and unloading at every stop
  await query(
    `UPDATE trips t SET started_at = t.departure_at,
       finished_at = t.departure_at + make_interval(mins => COALESCE(t.duration_min, 0) + $1 * (SELECT COUNT(*)::int FROM orders o WHERE o.trip_id = t.id))
     WHERE t.status = 'completed' AND t.started_at IS NULL`,
    [env.SERVICE_MINUTES_PER_STOP]
  );
  console.log(`History: ${orderCount} orders over ${DAYS} days`);

  // Air-raid alerts as they came from alerts.in.ua: in Kyiv every one to three days, in the region also between them
  let alerts = 0;
  for (let day = DAYS; day >= 1; day--) {
    for (const region of ['м. Київ', 'Київська область']) {
      if (rnd() > (region === 'м. Київ' ? 0.45 : 0.6)) continue;
      const startMin = int(0, 23 * 60);
      const length = int(15, 190);
      await query(
        `INSERT INTO air_alerts (region, source, started_at, ended_at)
         VALUES ($1, 'api', ($2::date + make_interval(mins => $3)) AT TIME ZONE 'Europe/Kyiv',
                 ($2::date + make_interval(mins => $3 + $4)) AT TIME ZONE 'Europe/Kyiv')`,
        [region, kyivDate(-day), startMin, length]
      );
      alerts++;
    }
  }
  // Outage schedule for today and tomorrow: every group is without power for one or two blocks of hours
  for (const [offset, date] of [kyivDate(0), kyivDate(1)].entries()) {
    for (const [g, group] of OUTAGE_GROUPS.entries()) {
      const first = 7 + ((g * 2 + offset * 3) % 12);
      const hours = [first, first + 1, first + 2];
      if (g % 3 === 0) hours.push((first + 8) % 24, (first + 9) % 24);
      await query(
        'INSERT INTO power_outages (outage_group, day, hour) SELECT $1, $2, h FROM unnest($3::smallint[]) AS h ON CONFLICT DO NOTHING',
        [group, date, hours]
      );
    }
  }
  console.log(`Risks: ${alerts} air-raid alerts, outage schedule for today and tomorrow`);

  // Today: new orders planned into trips through the real service (documents, notifications)
  const today = kyivDate(0);
  for (const r of routes) {
    for (const p of r.points.filter(() => rnd() < 0.75)) {
      await query(
        `INSERT INTO orders (client_id, point_id, weight_kg, volume_m3, places, planned_date, comment, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, now() - interval '20 hours')`,
        [p.clientId, p.id, round2(between(30, 300)), round2(between(0.3, 2.5)), int(1, 10), today, rnd() < 0.2 ? 'Розвантаження з тильного входу' : null]
      );
    }
  }
  await query(
    `INSERT INTO order_status_history (order_id, from_status, to_status, changed_by, changed_at)
     SELECT id, NULL, 'new', $1, created_at FROM orders WHERE planned_date = $2`,
    [admin.id, today]
  );
  const generated = await generateTrips(adminActor, { date: today, departureTime: '08:00' });
  console.log(`Today: ${generated.trips.length} trips generated`);

  // Three of today's trips are on the way; the first stops are delivered, with photos of signed waybills
  const browser = await launch({ headless: true, args: ['--no-sandbox'] });
  const photo = async (number: string, address: string, signed: boolean) => {
    const page = await browser.newPage();
    await page.setViewport({ width: 960, height: 700 });
    await page.setContent(waybillHtml(number, address, signed));
    const image = Buffer.from(await page.screenshot({ type: 'jpeg', quality: 82, fullPage: true }));
    await page.close();
    return image;
  };
  for (const [k, t] of generated.trips.slice(0, 3).entries()) {
    const [{ driver_id }] = await query<{ driver_id: string }>('SELECT driver_id FROM trips WHERE id = $1', [t.tripId]);
    const driver: Actor = { id: String(driver_id), role: 'driver' };
    await changeTripStatus(driver, Number(t.tripId), 'in_progress');
    const stops = await query<{ id: string; number: string; city: string; address: string }>(
      `SELECT o.id, o.number, p.city, p.address FROM orders o JOIN delivery_points p ON p.id = o.point_id
       LEFT JOIN route_points rp ON rp.point_id = p.id WHERE o.trip_id = $1 ORDER BY rp.position`,
      [t.tripId]
    );
    for (const [i, s] of stops.slice(0, k === 0 ? 3 : 2).entries()) {
      const needsReview = k === 1 && i === 1;
      const image = await photo(s.number, needsReview ? 'м. Київ, вул. Невідома, 1' : `м. ${s.city}, ${s.address}`, !needsReview);
      const key = `proofs/order-${s.id}/demo-${s.number}.jpg`;
      await storage.save(key, image, 'image/jpeg');
      const ai = needsReview
        ? { isWaybill: true, hasStamp: false, hasSignature: false, addressMatches: false, recognizedAddress: 'м. Київ, вул. Невідома, 1', confidence: 0.12, issues: ['no_stamp', 'no_signature', 'address_mismatch'], provider: `gemini:${env.GEMINI_MODEL}` }
        : { isWaybill: true, hasStamp: true, hasSignature: true, addressMatches: true, recognizedAddress: `м. ${s.city}, ${s.address}`, confidence: 0.97, issues: [], provider: `gemini:${env.GEMINI_MODEL}` };
      if (!needsReview) await changeOrderStatus(driver, Number(s.id), 'delivered');
      await query(
        `INSERT INTO delivery_proofs (order_id, file_path, status, ai_result, uploaded_by) VALUES ($1, $2, $3, $4, $5)`,
        [s.id, key, needsReview ? 'needs_review' : 'approved', JSON.stringify(ai), driver.id]
      );
      if (needsReview) {
        await query(
          `INSERT INTO notifications (user_id, type, title, body, link, params)
           SELECT id, 'proof_review', $1, $2, '/proofs', $3 FROM users WHERE role IN ('admin', 'manager')`,
          [`Фото ТТН ${s.number} потребує перевірки`, issuesText(ai.issues), JSON.stringify({ number: s.number, issues: ai.issues })]
        );
      }
    }
  }
  await browser.close();

  // Tomorrow: new orders waiting for trip generation, including points outside routes
  const tomorrow = kyivDate(1);
  let tomorrowCount = 0;
  for (const p of [...points.filter(() => rnd() < 0.6), ...outside]) {
    await query(
      `INSERT INTO orders (client_id, point_id, weight_kg, volume_m3, places, planned_date) VALUES ($1, $2, $3, $4, $5, $6)`,
      [p.clientId, p.id, round2(between(40, 350)), round2(between(0.3, 3)), int(1, 12), tomorrow]
    );
    tomorrowCount++;
  }
  await query(
    `INSERT INTO order_status_history (order_id, from_status, to_status, changed_by, changed_at)
     SELECT id, NULL, 'new', $1, created_at FROM orders WHERE planned_date = $2`,
    [admin.id, tomorrow]
  );
  console.log(`Tomorrow: ${tomorrowCount} new orders (${outside.length} without a route)`);
}

function waybillHtml(number: string, address: string, signed: boolean) {
  const stamp = signed
    ? `<div style="position:absolute;right:16px;top:14px;width:118px;height:118px;border:4px solid rgba(25,60,200,.7);border-radius:50%;color:rgba(25,60,200,.75);display:flex;align-items:center;justify-content:center;text-align:center;font-size:10px;font-weight:bold;transform:rotate(-12deg)">ОДЕРЖУВАЧ<br>ВАНТАЖУ<br>* КИЇВ *</div>
       <svg width="220" height="70"><path d="M8 45 C 25 10, 45 70, 70 30 C 85 10, 100 60, 125 35 S 170 20, 210 40" stroke="#0d47a1" stroke-width="3" fill="none"/></svg>`
    : 'М. П.';
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    body{font-family:'Times New Roman',serif;font-size:15px;padding:30px;background:#fbfaf5;width:900px}
    h1{text-align:center;font-size:20px}td,th{border:1px solid #222;padding:5px}table{border-collapse:collapse;width:100%}
    .box{position:relative;height:130px;border-top:1px solid #222;margin-top:30px;width:50%;margin-left:auto;padding-top:6px}
  </style></head><body>
    <div style="text-align:right;font-size:12px">Типова форма № 1-ТН</div>
    <h1>ТОВАРНО-ТРАНСПОРТНА НАКЛАДНА № ${number}</h1>
    <p>Перевізник: ${env.COMPANY_NAME}. Пункт навантаження: ${env.DEPOT_ADDRESS}</p>
    <p>Пункт розвантаження: <b>${address}</b></p>
    <table><tr><th>№</th><th>Вантаж</th><th>Місць</th><th>Маса, кг</th></tr><tr><td>1</td><td>Вантаж за замовленням ${number}</td><td>4</td><td>250</td></tr></table>
    <div class="box">Прийняв (відповідальна особа вантажоодержувача)<br>${stamp}</div>
  </body></html>`;
}

main()
  .then(() => console.log('Demo data is ready'))
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
    // The shared headless browser used for PDF documents would keep the process alive
    process.exit();
  });
