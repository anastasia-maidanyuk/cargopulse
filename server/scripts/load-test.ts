// Load test for the "API answers within 1 s with up to 100 000 orders" requirement.
// Creates a separate database cargopulse_load, fills it with one year of data (~100 000 orders,
// ~14 600 trips, ~400 000 status changes) by SQL, starts the API on it and measures typical requests.
//
// Usage: npm run research:load [-- --keep] [-- --runs 15]
//   --keep  leave the database for further experiments (it is dropped by default)
// Results: research/load-test.csv and a table in the console (median and 95th percentile, ms).
import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import 'dotenv/config';
import pg from 'pg';

const args = process.argv.slice(2);
const keep = args.includes('--keep');
// Measures the schema without the indexes of migration 005, to compare before and after
const withoutIndexes = args.includes('--no-indexes');
const runs = Number(args[args.indexOf('--runs') + 1]) || 15;
const baseUrl = process.env.DATABASE_URL!;
const DB = 'cargopulse_load';
const dbUrl = baseUrl.replace(/\/[^/?]+(\?|$)/, `/${DB}$1`);
const PORT = 4200;
const BASE = `http://127.0.0.1:${PORT}`;
const ADMIN = { email: 'load-admin@cargopulse.local', password: 'LoadAdmin12345' };
const env = {
  ...process.env,
  DATABASE_URL: dbUrl,
  PORT: String(PORT),
  SEED_ADMIN_EMAIL: ADMIN.email,
  SEED_ADMIN_PASSWORD: ADMIN.password,
  GEMINI_API_KEY: '',
  ROUTING_PROVIDER: 'haversine',
  STORAGE_DIR: 'storage-load',
};

async function sql(url: string, text: string) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return (await client.query(text)).rows;
  } finally {
    await client.end();
  }
}

function run(cmd: string, cmdArgs: string[]) {
  return new Promise<void>((resolve, reject) => {
    const child = spawn(cmd, cmdArgs, { env, shell: true, stdio: 'inherit' });
    child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} ${cmdArgs.join(' ')} exited with ${code}`))));
  });
}

/** One year of operations generated inside PostgreSQL; about a minute on a laptop. */
const FILL = `
INSERT INTO clients (name, edrpou)
SELECT 'ТОВ «Клієнт ' || i || '»', lpad((30000000 + i)::text, 8, '0') FROM generate_series(1, 200) i;

INSERT INTO delivery_points (client_id, name, city, address, latitude, longitude)
SELECT 1 + (i % 200), 'Точка ' || i, 'Київ', 'вул. Тестова, ' || i,
       50.37 + random() * 0.15, 30.38 + random() * 0.30
FROM generate_series(1, 1000) i;

INSERT INTO users (email, password_hash, first_name, last_name, role)
SELECT 'driver' || i || '@load.local', 'x', 'Водій', 'Номер ' || i, 'driver' FROM generate_series(1, 40) i;
INSERT INTO driver_profiles (user_id, license_number, license_expiry)
SELECT id, 'ВХХ' || lpad(id::text, 6, '0'), date '2030-01-01' FROM users WHERE role = 'driver';

INSERT INTO vehicles (model, license_plate, type, capacity_kg, volume_m3)
SELECT 'Renault Master', 'AA' || lpad(i::text, 4, '0') || 'BB', 'truck_3_5t', 3500, 18 FROM generate_series(1, 40) i;

INSERT INTO routes (name, driver_id, vehicle_id)
SELECT 'Маршрут ' || i, (SELECT id FROM users WHERE email = 'driver' || i || '@load.local'), i FROM generate_series(1, 40) i;

-- 25 points per route
INSERT INTO route_points (route_id, point_id, position)
SELECT 1 + (p - 1) / 25, p, 1 + (p - 1) % 25 FROM generate_series(1, 1000) p;

-- One trip per route and working day for a year
INSERT INTO trips (route_id, driver_id, vehicle_id, departure_at, status, distance_km, duration_min, distance_source)
SELECT r.id, r.driver_id, r.vehicle_id, (d + time '08:00') AT TIME ZONE 'Europe/Kyiv',
       CASE WHEN d < current_date THEN 'completed' ELSE 'planned' END::trip_status,
       round((40 + random() * 60)::numeric, 2), 90 + (random() * 120)::int, 'haversine'
FROM routes r
CROSS JOIN generate_series(current_date - 365, current_date, interval '1 day') AS g(d0)
CROSS JOIN LATERAL (SELECT g.d0::date AS d) dd
WHERE extract(isodow FROM d) < 7;

-- 6–10 orders per trip (8 on average, ~100 000 in total), points of the trip's route
INSERT INTO orders (client_id, point_id, trip_id, weight_kg, volume_m3, places, status, planned_date, delivered_at, created_at, updated_at)
SELECT p.client_id, p.id, t.id, round((30 + random() * 270)::numeric, 2), round((0.2 + random() * 2)::numeric, 2), 1 + (random() * 9)::int,
       s.status, (t.departure_at AT TIME ZONE 'Europe/Kyiv')::date,
       CASE WHEN s.status = 'delivered' THEN t.departure_at + interval '2 hours' END,
       t.departure_at - interval '1 day', t.departure_at + interval '3 hours'
FROM trips t
CROSS JOIN LATERAL (SELECT 6 + (t.id % 5)::int AS n) k
CROSS JOIN LATERAL (
  SELECT rp.point_id FROM route_points rp WHERE rp.route_id = t.route_id ORDER BY random() LIMIT k.n
) pick
JOIN delivery_points p ON p.id = pick.point_id
CROSS JOIN LATERAL (
  SELECT CASE
    WHEN t.status = 'planned' THEN 'planned'
    WHEN r < 0.88 THEN 'delivered' WHEN r < 0.95 THEN 'delayed' ELSE 'cancelled' END::order_status AS status
  FROM (SELECT random() AS r) x
) s;

-- History: new -> planned -> in_transit -> final status
INSERT INTO order_status_history (order_id, from_status, to_status, changed_at)
SELECT o.id, NULL::order_status, 'new'::order_status, o.created_at FROM orders o
UNION ALL SELECT o.id, 'new'::order_status, 'planned'::order_status, o.created_at + interval '6 hours' FROM orders o
UNION ALL SELECT o.id, 'planned'::order_status, 'in_transit'::order_status, o.created_at + interval '1 day' FROM orders o WHERE o.status NOT IN ('planned', 'cancelled')
UNION ALL SELECT o.id, 'in_transit'::order_status, o.status, o.updated_at FROM orders o WHERE o.status IN ('delivered', 'delayed');

ANALYZE;
`;

interface Case {
  name: string;
  path: string;
}
const today = new Date().toISOString().slice(0, 10);
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
const month = `from=${daysAgo(30)}&to=${today}`;
const year = `from=${daysAgo(365)}&to=${today}`;
const CASES: Case[] = [
  { name: 'Orders: first page', path: '/api/orders?page=1&pageSize=20' },
  { name: 'Orders: status filter', path: '/api/orders?status=delayed' },
  { name: 'Orders: period filter (month)', path: `/api/orders?dateFrom=${daysAgo(30)}&dateTo=${today}` },
  { name: 'Orders: client filter', path: '/api/orders?clientId=17' },
  { name: 'Orders: text search', path: '/api/orders?search=' + encodeURIComponent('Точка 77') },
  { name: 'Orders: deep page (offset 50 000)', path: '/api/orders?page=2500&pageSize=20' },
  { name: 'Order card with history', path: '/api/orders/50000' },
  { name: 'Trips: first page', path: '/api/trips?page=1' },
  { name: 'Trip card', path: '/api/trips/7000' },
  { name: 'Report summary (month)', path: `/api/reports/summary?${month}` },
  { name: 'Report summary (year)', path: `/api/reports/summary?${year}` },
  { name: 'Dynamics by day (month)', path: `/api/reports/orders-dynamics?${month}&groupBy=day` },
  { name: 'Dynamics by month (year)', path: `/api/reports/orders-dynamics?${year}&groupBy=month` },
  { name: 'Drivers report (year)', path: `/api/reports/drivers?${year}` },
  { name: 'Vehicles report (year)', path: `/api/reports/vehicles?${year}` },
  { name: 'Trips report (month)', path: `/api/reports/trips?${month}` },
  { name: 'Excel export (month)', path: `/api/reports/export?${month}&format=xlsx` },
];

async function measure(cookie: string) {
  const results: { name: string; median: number; p95: number; max: number; status: number }[] = [];
  for (const c of CASES) {
    const times: number[] = [];
    let status = 0;
    // The first request warms up caches and is not counted
    for (let i = 0; i <= runs; i++) {
      const t = performance.now();
      const res = await fetch(BASE + c.path, { headers: { cookie } });
      await res.arrayBuffer();
      status = res.status;
      if (i > 0) times.push(performance.now() - t);
    }
    times.sort((a, b) => a - b);
    const at = (q: number) => times[Math.min(times.length - 1, Math.ceil(q * times.length) - 1)];
    results.push({ name: c.name, median: at(0.5), p95: at(0.95), max: times[times.length - 1], status });
  }
  return results;
}

let server: ReturnType<typeof spawn> | undefined;
try {
  await sql(baseUrl, `DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
  await sql(baseUrl, `CREATE DATABASE ${DB}`);
  await run('npx', ['tsx', 'src/db/migrate.ts']);
  await run('npx', ['tsx', 'src/db/seed.ts']);
  if (withoutIndexes) {
    await sql(
      dbUrl,
      `DROP INDEX orders_number_trgm_idx, orders_planned_date_idx, orders_client_id_idx, orders_point_id_idx,
                  trips_route_id_idx, order_status_history_delayed_idx`
    );
  }
  let t = performance.now();
  await sql(dbUrl, FILL);
  const [counts] = await sql(
    dbUrl,
    `SELECT (SELECT COUNT(*) FROM orders)::int AS orders, (SELECT COUNT(*) FROM trips)::int AS trips,
            (SELECT COUNT(*) FROM order_status_history)::int AS history, pg_size_pretty(pg_database_size(current_database())) AS size`
  );
  console.log(`Data generated in ${((performance.now() - t) / 1000).toFixed(1)} s:`, counts);

  server = spawn('npx', ['tsx', 'src/index.ts'], { env, shell: true, stdio: ['ignore', 'ignore', 'inherit'] });
  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch(`${BASE}/api/health`)).ok) break;
    } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  const login = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(ADMIN) });
  const cookie = login.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');

  t = performance.now();
  const results = await measure(cookie);
  console.log(`\n${counts.orders} orders, ${runs} runs per request (${((performance.now() - t) / 1000).toFixed(0)} s)\n`);
  console.log('request                               | median, ms | p95, ms | max, ms | status');
  for (const r of results) {
    console.log(
      `${r.name.padEnd(37)} | ${r.median.toFixed(1).padStart(10)} | ${r.p95.toFixed(1).padStart(7)} | ${r.max.toFixed(1).padStart(7)} | ${r.status}${r.p95 > 1000 ? '  > 1 s' : ''}`
    );
  }
  await mkdir('research', { recursive: true });
  await writeFile(
    `research/load-test${withoutIndexes ? '-no-indexes' : ''}.csv`,
    ['request,median_ms,p95_ms,max_ms,status', ...results.map((r) => `"${r.name}",${r.median.toFixed(2)},${r.p95.toFixed(2)},${r.max.toFixed(2)},${r.status}`)].join('\n')
  );
  console.log(`\nSaved research/load-test${withoutIndexes ? '-no-indexes' : ''}.csv`);
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  if (server) {
    if (process.platform === 'win32') spawn('taskkill', ['/pid', String(server.pid), '/T', '/F'], { stdio: 'ignore' });
    else server.kill();
    await new Promise((r) => setTimeout(r, 1500));
  }
  if (!keep) await sql(baseUrl, `DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`).catch(() => {});
  process.exit(process.exitCode ?? 0);
}
