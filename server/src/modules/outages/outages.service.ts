import { z } from 'zod';
import { type Db, pool, query, withTransaction } from '../../db/pool.js';
import { dateString } from '../../lib/sql.js';

/** Outage groups (queues) of the power company: 1.1, 1.2 ... 6.2 */
export const OUTAGE_GROUPS = ['1', '2', '3', '4', '5', '6'].flatMap((q) => [`${q}.1`, `${q}.2`]);

export const outageGroupSchema = z.string().regex(/^[1-6]\.[12]$/, 'Outage group must look like 3.1');
export const outageDaySchema = z.object({ date: dateString });
export const outageUpdateSchema = z.object({
  date: dateString,
  group: outageGroupSchema,
  hours: z.array(z.number().int().min(0).max(23)).max(24),
});
export const outageCopySchema = z.object({ from: dateString, to: dateString });

/** Hours without power by outage group for the day. */
export async function outageHours(day: string, db: Db = pool) {
  const rows = await query<{ group: string; hours: number[] }>(
    `SELECT outage_group AS "group", array_agg(hour ORDER BY hour) AS hours FROM power_outages WHERE day = $1 GROUP BY outage_group`,
    [day],
    db
  );
  return new Map(rows.map((r) => [r.group, r.hours]));
}

export async function getSchedule(day: string) {
  const hours = await outageHours(day);
  const points = await query<{ group: string; count: number }>(
    'SELECT outage_group AS "group", COUNT(*)::int AS count FROM delivery_points WHERE outage_group IS NOT NULL GROUP BY outage_group'
  );
  return {
    date: day,
    groups: OUTAGE_GROUPS.map((group) => ({
      group,
      hours: hours.get(group) ?? [],
      points: points.find((p) => p.group === group)?.count ?? 0,
    })),
  };
}

export async function setGroupHours(day: string, group: string, hours: number[]) {
  await withTransaction(async (db) => {
    await query('DELETE FROM power_outages WHERE day = $1 AND outage_group = $2', [day, group], db);
    await query(
      `INSERT INTO power_outages (outage_group, day, hour) SELECT $2, $1, h FROM unnest($3::smallint[]) AS h ON CONFLICT DO NOTHING`,
      [day, group, [...new Set(hours)]],
      db
    );
  });
  return getSchedule(day);
}

/** Schedules often repeat, so a day can be filled from another one. */
export async function copySchedule(from: string, to: string) {
  await withTransaction(async (db) => {
    await query('DELETE FROM power_outages WHERE day = $1', [to], db);
    await query(`INSERT INTO power_outages (outage_group, day, hour) SELECT outage_group, $2, hour FROM power_outages WHERE day = $1`, [from, to], db);
  });
  return getSchedule(to);
}

const kyivParts = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Kyiv',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  hourCycle: 'h23',
});

/** "2026-11-28T12:40:00Z" -> { day: "2026-11-28", hour: 14 } in Kyiv time */
export function kyivDayHour(iso: string) {
  const parts = Object.fromEntries(kyivParts.formatToParts(new Date(iso)).map((p) => [p.type, p.value]));
  return { day: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour) };
}

/** Merges consecutive hours into periods: [9, 10, 11, 15] -> [{from: 9, to: 12}, {from: 15, to: 16}] */
export function hourPeriods(hours: number[]) {
  const periods: { from: number; to: number }[] = [];
  for (const h of [...hours].sort((a, b) => a - b)) {
    const last = periods.at(-1);
    if (last && last.to === h) last.to = h + 1;
    else periods.push({ from: h, to: h + 1 });
  }
  return periods;
}
