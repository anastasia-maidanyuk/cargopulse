import { z } from 'zod';
import { env } from '../../config/env.js';
import { type Db, pool, query, withTransaction } from '../../db/pool.js';
import { ALERT_REGIONS, AlertsRateLimitError, fetchActiveRegions } from '../../lib/alerts.js';
import { notifyRoles, notifyUsers } from '../notifications/notifications.service.js';

export const regionSchema = z.enum(ALERT_REGIONS);
export const manualAlertSchema = z.object({ region: regionSchema, active: z.boolean() });

type Source = 'api' | 'manual';

export interface ActiveAlert {
  region: string;
  startedAt: string;
  sources: Source[];
}

/** Last poll of alerts.in.ua, shown to the dispatcher so a broken feed is visible. */
const feed: { lastSyncAt: string | null; error: string | null } = { lastSyncAt: null, error: null };

export async function activeAlerts(db: Db = pool): Promise<ActiveAlert[]> {
  return query<ActiveAlert>(
    `SELECT region, MIN(started_at) AS "startedAt", array_agg(DISTINCT source) AS sources
     FROM air_alerts WHERE ended_at IS NULL GROUP BY region ORDER BY MIN(started_at)`,
    [],
    db
  );
}

export async function activeRegions(db: Db = pool) {
  return new Set((await activeAlerts(db)).map((a) => a.region));
}

export async function getAlerts() {
  const [active, history] = await Promise.all([
    activeAlerts(),
    query(
      `SELECT id, region, source, started_at AS "startedAt", ended_at AS "endedAt",
              ROUND(EXTRACT(EPOCH FROM (COALESCE(ended_at, now()) - started_at)) / 60)::int AS "durationMin"
       FROM air_alerts ORDER BY started_at DESC, id DESC LIMIT 30`
    ),
  ]);
  return {
    mode: env.ALERTS_API_TOKEN ? 'api' : 'demo',
    feed,
    regions: ALERT_REGIONS,
    relevantRegions: [...(await relevantRegions())],
    active,
    history,
  };
}

/** Regions where the company works: the depot and every delivery point. */
async function relevantRegions() {
  const rows = await query<{ region: string }>('SELECT DISTINCT region FROM delivery_points WHERE region IS NOT NULL');
  return new Set([env.DEPOT_REGION, ...rows.map((r) => r.region)]);
}

/**
 * Brings the open alerts of one source in line with the given set of regions.
 * Returns the regions where an alert started or ended counting all sources together.
 */
async function sync(source: Source, apply: (db: Db) => Promise<void>) {
  const changes = await withTransaction(async (db) => {
    // One writer at a time, so the poller and a dispatcher don't open the same alert twice
    await query('SELECT pg_advisory_xact_lock(hashtext($1))', ['air_alerts'], db);
    const before = await activeRegions(db);
    await apply(db);
    const after = await activeRegions(db);
    return {
      started: [...after].filter((r) => !before.has(r)),
      ended: [...before].filter((r) => !after.has(r)),
    };
  });
  const relevant = await relevantRegions();
  for (const region of changes.started) if (relevant.has(region)) await announce(region, true);
  for (const region of changes.ended) if (relevant.has(region)) await announce(region, false);
  return changes;
}

async function syncApi(regions: Set<string>) {
  return sync('api', async (db) => {
    await query(
      `UPDATE air_alerts SET ended_at = now() WHERE source = 'api' AND ended_at IS NULL AND NOT (region = ANY($1::text[]))`,
      [[...regions]],
      db
    );
    await query(
      `INSERT INTO air_alerts (region, source) SELECT r, 'api' FROM unnest($1::text[]) AS r
       ON CONFLICT (region, source) WHERE ended_at IS NULL DO NOTHING`,
      [[...regions]],
      db
    );
  });
}

/** Dispatcher switches an alert on or off by hand: demo mode, or when the feed is unavailable. */
export async function setManualAlert(region: string, active: boolean) {
  await sync('manual', async (db) => {
    if (active) {
      await query(
        `INSERT INTO air_alerts (region, source) VALUES ($1, 'manual') ON CONFLICT (region, source) WHERE ended_at IS NULL DO NOTHING`,
        [region],
        db
      );
    } else {
      // Ending the alert by hand also closes one taken from the feed; the next poll reopens it if it still goes on
      await query('UPDATE air_alerts SET ended_at = now() WHERE region = $1 AND ended_at IS NULL', [region], db);
    }
  });
  return getAlerts();
}

/** Tells dispatchers and the drivers whose trips today go through the region. */
async function announce(region: string, active: boolean) {
  const title = active ? `Повітряна тривога: ${region}` : `Відбій тривоги: ${region}`;
  await notifyRoles(['admin', 'manager'], { type: 'air_alert', title, link: '/dashboard', params: { region, active } });
  const trips = await query<{ id: string; driverId: string }>(
    `SELECT DISTINCT t.id, t.driver_id AS "driverId"
     FROM trips t JOIN orders o ON o.trip_id = t.id JOIN delivery_points p ON p.id = o.point_id
     WHERE t.driver_id IS NOT NULL AND (t.status = 'in_progress'
       OR (t.status = 'planned' AND (t.departure_at AT TIME ZONE 'Europe/Kyiv')::date = (now() AT TIME ZONE 'Europe/Kyiv')::date))
       AND (p.region = $1 OR $1 = $2)`,
    [region, env.DEPOT_REGION]
  );
  for (const trip of trips) {
    await notifyUsers([trip.driverId], {
      type: 'air_alert',
      title,
      body: active ? 'Дотримуйтесь правил безпеки, за потреби перечекайте в укритті' : undefined,
      link: `/trips/${trip.id}`,
      params: { region, active, tripId: Number(trip.id) },
    });
  }
}

/** Minutes the trip spent under alerts in the regions of its stops and of the depot. */
export async function alertMinutes(tripId: number) {
  const [row] = await query<{ minutes: number }>(
    `WITH trip AS (
       SELECT started_at AS s, COALESCE(finished_at, now()) AS f FROM trips WHERE id = $1 AND started_at IS NOT NULL
     ), regions AS (
       SELECT DISTINCT p.region FROM orders o JOIN delivery_points p ON p.id = o.point_id WHERE o.trip_id = $1 AND p.region IS NOT NULL
       UNION SELECT $2
     ), periods AS (
       SELECT GREATEST(a.started_at, trip.s) AS s, LEAST(COALESCE(a.ended_at, now()), trip.f) AS f
       FROM air_alerts a, trip WHERE a.region IN (SELECT region FROM regions)
         AND a.started_at < trip.f AND COALESCE(a.ended_at, now()) > trip.s
     ), ordered AS (
       -- Alerts in several regions at once overlap, so the time is counted on their union
       SELECT s, f, MAX(f) OVER (ORDER BY s ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS prev_f FROM periods
     ), grouped AS (
       SELECT s, f, SUM(CASE WHEN prev_f IS NULL OR s > prev_f THEN 1 ELSE 0 END) OVER (ORDER BY s) AS grp FROM ordered
     )
     SELECT COALESCE(ROUND(SUM(EXTRACT(EPOCH FROM f - s)) / 60), 0)::int AS minutes
     FROM (SELECT MIN(s) AS s, MAX(f) AS f FROM grouped GROUP BY grp) u`,
    [tripId, env.DEPOT_REGION]
  );
  return row?.minutes ?? 0;
}

let timer: NodeJS.Timeout | null = null;

/** Polls alerts.in.ua while the server runs; does nothing without a token. */
export function startAlertsPolling() {
  if (!env.ALERTS_API_TOKEN || timer) return;
  const tick = async () => {
    let delay = env.ALERTS_POLL_SECONDS * 1000;
    try {
      await syncApi(await fetchActiveRegions());
      feed.lastSyncAt = new Date().toISOString();
      feed.error = null;
    } catch (error) {
      feed.error = (error as Error).message;
      // Wait longer after hitting the limit, so the token isn't blocked
      if (error instanceof AlertsRateLimitError) delay *= 4;
      console.error('Air-raid alerts update failed:', feed.error);
    }
    timer = setTimeout(tick, delay);
  };
  timer = setTimeout(tick, 0);
}
