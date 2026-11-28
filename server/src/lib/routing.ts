import { z } from 'zod';
import { env } from '../config/env.js';
import { type GeoPoint, haversineKm } from './geo.js';

export type DistanceSource = 'osrm' | 'haversine';

export interface RouteLeg {
  distanceKm: number;
  durationMin: number;
}

/** Closed route depot -> points -> depot with a leg for each step. */
export interface RoutePlan {
  distanceKm: number;
  durationMin: number;
  /** legs[i] leads to points[i]; the last leg returns to the depot */
  legs: RouteLeg[];
  /** Straight-line length of the same route, kept for comparison with the road distance */
  straightKm: number;
  source: DistanceSource;
}

/** Any service that returns road distance and driving time along a path of points. */
export interface RoutingProvider {
  readonly name: DistanceSource;
  legs(path: GeoPoint[]): Promise<RouteLeg[]>;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

// Without a road network the driving time is estimated from the average city speed
const AVERAGE_SPEED_KMH = 35;

class HaversineProvider implements RoutingProvider {
  readonly name = 'haversine' as const;

  async legs(path: GeoPoint[]) {
    const legs: RouteLeg[] = [];
    for (let i = 1; i < path.length; i++) {
      const km = haversineKm(path[i - 1], path[i]);
      legs.push({ distanceKm: round2(km), durationMin: Math.round((km / AVERAGE_SPEED_KMH) * 60) });
    }
    return legs;
  }
}

const osrmResponse = z.object({
  code: z.string(),
  message: z.string().optional(),
  routes: z
    .array(z.object({ legs: z.array(z.object({ distance: z.number(), duration: z.number() })) }))
    .optional(),
});

const OSRM_TIMEOUT_MS = 8_000;

/** OSRM HTTP API: /route/v1/driving/{lon,lat;lon,lat;...}, distances in metres, durations in seconds. */
class OsrmProvider implements RoutingProvider {
  readonly name = 'osrm' as const;
  private readonly cache = new Map<string, RouteLeg[]>();

  async legs(path: GeoPoint[]) {
    const coords = path.map((p) => `${p.longitude.toFixed(6)},${p.latitude.toFixed(6)}`).join(';');
    const cached = this.cache.get(coords);
    if (cached) return cached;

    const url = `${env.OSRM_URL.replace(/\/$/, '')}/route/v1/driving/${coords}?overview=false&steps=false`;
    const res = await fetch(url, { signal: AbortSignal.timeout(OSRM_TIMEOUT_MS) });
    const data = osrmResponse.parse(await res.json());
    if (data.code !== 'Ok' || !data.routes?.[0]) throw new Error(`OSRM: ${data.code} ${data.message ?? ''}`);

    const legs = data.routes[0].legs.map((leg) => ({
      distanceKm: round2(leg.distance / 1000),
      durationMin: Math.round(leg.duration / 60),
    }));
    // Routes are recalculated often with the same points, so recent answers are kept in memory
    if (this.cache.size >= 500) this.cache.delete(this.cache.keys().next().value!);
    this.cache.set(coords, legs);
    return legs;
  }
}

const haversine = new HaversineProvider();
export const routingProvider: RoutingProvider = env.ROUTING_PROVIDER === 'osrm' ? new OsrmProvider() : haversine;

/** Road distance and time of the round trip; if the routing service fails, straight lines are used. */
export async function planRoundTrip(depot: GeoPoint, points: GeoPoint[]): Promise<RoutePlan> {
  if (points.length === 0) return { distanceKm: 0, durationMin: 0, legs: [], straightKm: 0, source: routingProvider.name };
  const path = [depot, ...points, depot];
  const straight = await haversine.legs(path);
  const straightKm = round2(straight.reduce((sum, l) => sum + l.distanceKm, 0));

  let legs = straight;
  let source: DistanceSource = 'haversine';
  if (routingProvider !== haversine) {
    try {
      legs = await routingProvider.legs(path);
      source = routingProvider.name;
    } catch (error) {
      console.error('Routing service is unavailable, straight-line distance is used', error);
    }
  }
  return {
    distanceKm: round2(legs.reduce((sum, l) => sum + l.distanceKm, 0)),
    durationMin: legs.reduce((sum, l) => sum + l.durationMin, 0),
    legs,
    straightKm,
    source,
  };
}

/** Leg stored with a route or a trip; pointId is null for the way back to the depot. */
export interface StoredLeg extends RouteLeg {
  pointId: string | null;
}

/**
 * Planned arrival at each stop: departure + driving time of the legs so far + unloading time
 * at every previous stop. Returns arrival times by point id and the planned return to the depot.
 */
export function arrivalTimes(departureAt: string | Date, legs: StoredLeg[] | null, serviceMinutes: number) {
  const byPoint = new Map<string, Date>();
  if (!legs?.length) return { byPoint, returnAt: null as Date | null };
  let time = new Date(departureAt).getTime();
  let returnAt: Date | null = null;
  for (const leg of legs) {
    time += leg.durationMin * 60_000;
    if (leg.pointId === null) {
      returnAt = new Date(time);
      break;
    }
    byPoint.set(leg.pointId, new Date(time));
    time += serviceMinutes * 60_000;
  }
  return { byPoint, returnAt };
}

/** Pairwise road distances and driving times; matrix[i][j] is the way from point i to point j (may differ from j -> i). */
export interface DistanceMatrix {
  distanceKm: number[][];
  durationMin: number[][];
  source: DistanceSource;
}

const osrmTable = z.object({
  code: z.string(),
  message: z.string().optional(),
  distances: z.array(z.array(z.number().nullable())).optional(),
  durations: z.array(z.array(z.number().nullable())).optional(),
});

function haversineMatrix(points: GeoPoint[]): DistanceMatrix {
  const distanceKm = points.map((a) => points.map((b) => haversineKm(a, b)));
  return {
    distanceKm,
    durationMin: distanceKm.map((row) => row.map((km) => (km / AVERAGE_SPEED_KMH) * 60)),
    source: 'haversine',
  };
}

/** OSRM /table service: one request for the whole matrix; straight lines if the service fails. */
export async function distanceMatrix(points: GeoPoint[]): Promise<DistanceMatrix> {
  if (env.ROUTING_PROVIDER !== 'osrm' || points.length < 2) return haversineMatrix(points);
  try {
    const coords = points.map((p) => `${p.longitude.toFixed(6)},${p.latitude.toFixed(6)}`).join(';');
    const url = `${env.OSRM_URL.replace(/\/$/, '')}/table/v1/driving/${coords}?annotations=distance,duration`;
    const res = await fetch(url, { signal: AbortSignal.timeout(OSRM_TIMEOUT_MS) });
    const data = osrmTable.parse(await res.json());
    if (data.code !== 'Ok' || !data.distances || !data.durations) throw new Error(`OSRM: ${data.code} ${data.message ?? ''}`);
    // A pair without a road connection gets the straight line instead of null
    const fallback = haversineMatrix(points);
    return {
      distanceKm: data.distances.map((row, i) => row.map((m, j) => (m == null ? fallback.distanceKm[i][j] : m / 1000))),
      durationMin: data.durations.map((row, i) => row.map((s, j) => (s == null ? fallback.durationMin[i][j] : s / 60))),
      source: 'osrm',
    };
  } catch (error) {
    console.error('Routing service is unavailable, straight-line matrix is used', error);
    return haversineMatrix(points);
  }
}

const osrmGeometry = z.object({
  code: z.string(),
  routes: z.array(z.object({ geometry: z.object({ coordinates: z.array(z.tuple([z.number(), z.number()])) }) })).optional(),
});
const geometryCache = new Map<string, [number, number][]>();

/**
 * Line of the route along the roads for drawing on a map, as [latitude, longitude] pairs.
 * Without the routing service the points are joined by straight lines.
 */
export async function routeGeometry(path: GeoPoint[]): Promise<{ line: [number, number][]; source: DistanceSource }> {
  const straight = path.map((p) => [p.latitude, p.longitude] as [number, number]);
  if (env.ROUTING_PROVIDER !== 'osrm' || path.length < 2) return { line: straight, source: 'haversine' };
  const coords = path.map((p) => `${p.longitude.toFixed(6)},${p.latitude.toFixed(6)}`).join(';');
  const cached = geometryCache.get(coords);
  if (cached) return { line: cached, source: 'osrm' };
  try {
    const url = `${env.OSRM_URL.replace(/\/$/, '')}/route/v1/driving/${coords}?overview=simplified&geometries=geojson&steps=false`;
    const res = await fetch(url, { signal: AbortSignal.timeout(OSRM_TIMEOUT_MS) });
    const data = osrmGeometry.parse(await res.json());
    const line = data.routes?.[0]?.geometry.coordinates.map(([lng, lat]) => [lat, lng] as [number, number]);
    if (data.code !== 'Ok' || !line?.length) throw new Error(`OSRM: ${data.code}`);
    if (geometryCache.size >= 300) geometryCache.delete(geometryCache.keys().next().value!);
    geometryCache.set(coords, line);
    return { line, source: 'osrm' };
  } catch (error) {
    console.error('Route geometry is unavailable, straight lines are used', error);
    return { line: straight, source: 'haversine' };
  }
}
