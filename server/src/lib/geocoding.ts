import { env } from '../config/env.js';

export interface Coordinates {
  latitude: number;
  longitude: number;
}

// Nominatim allows one request per second and asks every app to name itself
const MIN_INTERVAL_MS = 1100;
const USER_AGENT = 'CargoPulse/1.0 (logistics information system)';
let queue: Promise<unknown> = Promise.resolve();
let lastRequestAt = 0;

/** Runs requests one after another with the pause the geocoder asks for. */
function throttled<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(async () => {
    const wait = lastRequestAt + MIN_INTERVAL_MS - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastRequestAt = Date.now();
    return fn();
  });
  queue = run.catch(() => {});
  return run;
}

/**
 * Coordinates of an address in Ukraine from OpenStreetMap (Nominatim), or null when it isn't found
 * or geocoding is switched off. Free-form "address, city" finds Ukrainian addresses best.
 */
export async function geocode(city: string, address: string): Promise<Coordinates | null> {
  if (env.GEOCODING_PROVIDER === 'none') return null;
  const url = new URL(env.GEOCODER_URL);
  url.searchParams.set('q', `${address}, ${city}`);
  url.searchParams.set('format', 'jsonv2');
  url.searchParams.set('limit', '1');
  url.searchParams.set('countrycodes', 'ua');
  url.searchParams.set('accept-language', 'uk');
  try {
    const res = await throttled(() => fetch(url, { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(10_000) }));
    if (!res.ok) throw new Error(`Geocoder answered ${res.status}`);
    const [place] = (await res.json()) as { lat: string; lon: string }[];
    return place ? { latitude: Number(place.lat), longitude: Number(place.lon) } : null;
  } catch (error) {
    console.error('Geocoding failed', error);
    return null;
  }
}
