import { env } from '../config/env.js';

/**
 * Regions in the order used by the alerts.in.ua "by oblast" endpoint: the answer is a string with one
 * character per region in this order (A = alert, P = alert in a part of the region, N = no alert).
 */
export const ALERT_REGIONS = [
  'Автономна Республіка Крим',
  'Волинська область',
  'Вінницька область',
  'Дніпропетровська область',
  'Донецька область',
  'Житомирська область',
  'Закарпатська область',
  'Запорізька область',
  'Івано-Франківська область',
  'м. Київ',
  'Київська область',
  'Кіровоградська область',
  'Луганська область',
  'Львівська область',
  'Миколаївська область',
  'Одеська область',
  'Полтавська область',
  'Рівненська область',
  'м. Севастополь',
  'Сумська область',
  'Тернопільська область',
  'Харківська область',
  'Херсонська область',
  'Хмельницька область',
  'Черкаська область',
  'Чернівецька область',
  'Чернігівська область',
] as const;

export class AlertsRateLimitError extends Error {}

/** Parses the status string; a region is under alert if the whole region or a part of it is. */
export function parseRegionStatuses(statuses: string): Set<string> {
  const active = new Set<string>();
  ALERT_REGIONS.forEach((region, i) => {
    const c = statuses[i];
    if (c === 'A' || c === 'P') active.add(region);
  });
  return active;
}

/** Regions with an active air-raid alert right now, from alerts.in.ua. */
export async function fetchActiveRegions(): Promise<Set<string>> {
  const res = await fetch(`${env.ALERTS_API_URL}/iot/active_air_raid_alerts_by_oblast.json`, {
    headers: { Authorization: `Bearer ${env.ALERTS_API_TOKEN}` },
    signal: AbortSignal.timeout(10_000),
  });
  if (res.status === 429) throw new AlertsRateLimitError('alerts.in.ua rate limit reached');
  if (!res.ok) throw new Error(`alerts.in.ua answered ${res.status}`);
  const body: unknown = await res.json();
  if (typeof body !== 'string' || body.length < ALERT_REGIONS.length) throw new Error('Unexpected answer from alerts.in.ua');
  return parseRegionStatuses(body);
}
