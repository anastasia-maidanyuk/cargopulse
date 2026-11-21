// Computational experiment for the route optimisation chapter.
// Random sets of delivery points inside Kyiv, the depot in the city centre; for each set every method
// (given order, nearest neighbour, + 2-opt, + 2-opt + Or-opt, exact Held–Karp) is run on the same matrix.
//
// Usage:
//   npm run research:routes                     straight-line matrix, 100 sets per size (offline, reproducible)
//   npm run research:routes -- --osrm --trials 10   road matrix from OSRM (keep trials small for the public server)
// Results: research/route-optimization-<source>.csv (every run) and a summary table in the console.
import { mkdir, writeFile } from 'node:fs/promises';
import 'dotenv/config';
import { type GeoPoint, haversineKm } from '../src/lib/geo.js';
import { compareMethods, EXACT_MAX_STOPS, type OptimizationMethod } from '../src/lib/route-optimizer.js';

const args = process.argv.slice(2);
const useOsrm = args.includes('--osrm');
const trials = Number(args[args.indexOf('--trials') + 1]) || (useOsrm ? 10 : 100);
const SIZES = [5, 8, 10, 12, 15, 20, 30];
const DEPOT: GeoPoint = { latitude: 50.4501, longitude: 30.5234 };
// Kyiv within the ring road
const BOX = { minLat: 50.37, maxLat: 50.52, minLng: 30.38, maxLng: 30.68 };

process.env.ROUTING_PROVIDER = useOsrm ? 'osrm' : 'haversine';
const { distanceMatrix } = await import('../src/lib/routing.js');

/** Seeded generator (mulberry32), so every run produces the same point sets */
function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const METHODS: OptimizationMethod[] = ['current', 'nearest_neighbour', 'two_opt', 'two_opt_or_opt', 'exact'];
interface Row {
  n: number;
  trial: number;
  method: OptimizationMethod;
  km: number;
  gapPercent: number;
  timeMs: number;
  optimal: boolean;
  roadToStraight: number | null;
}
const rows: Row[] = [];

for (const n of SIZES) {
  for (let trial = 0; trial < trials; trial++) {
    const rnd = random(n * 1000 + trial);
    const points: GeoPoint[] = Array.from({ length: n }, () => ({
      latitude: BOX.minLat + rnd() * (BOX.maxLat - BOX.minLat),
      longitude: BOX.minLng + rnd() * (BOX.maxLng - BOX.minLng),
    }));
    const matrix = await distanceMatrix([DEPOT, ...points]);
    if (useOsrm && matrix.source !== 'osrm') throw new Error('OSRM is unavailable, the experiment is stopped');
    // "Given order" is the order in which the points were created, i.e. an unplanned route
    const results = compareMethods(matrix.distanceKm, points.map((_, i) => i + 1));
    // Reference: the exact optimum when it is computed, otherwise the best order found
    const reference = Math.min(...results.map((r) => r.cost));

    let roadToStraight: number | null = null;
    if (useOsrm) {
      // Same best order measured along straight lines
      const all = [DEPOT, ...points];
      const best = results.reduce((a, b) => (b.cost < a.cost ? b : a)).order;
      const path = [0, ...best, 0];
      let straight = 0;
      for (let i = 1; i < path.length; i++) straight += haversineKm(all[path[i - 1]], all[path[i]]);
      roadToStraight = reference / straight;
      // Public demo server: no more than one request per second
      await new Promise((r) => setTimeout(r, 1100));
    }

    for (const r of results) {
      rows.push({
        n,
        trial,
        method: r.method,
        km: r.cost,
        gapPercent: ((r.cost - reference) / reference) * 100,
        timeMs: r.timeMs,
        optimal: r.cost - reference < 1e-6,
        roadToStraight,
      });
    }
  }
  process.stdout.write(`n = ${n} done\n`);
}

const source = useOsrm ? 'osrm' : 'haversine';
await mkdir('research', { recursive: true });
const csv = [
  'points,trial,method,distance_km,gap_percent,time_ms,optimal,road_to_straight',
  ...rows.map((r) =>
    [r.n, r.trial, r.method, r.km.toFixed(3), r.gapPercent.toFixed(3), r.timeMs.toFixed(4), r.optimal ? 1 : 0, r.roadToStraight?.toFixed(3) ?? ''].join(',')
  ),
].join('\n');
const file = `research/route-optimization-${source}.csv`;
await writeFile(file, csv);

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
console.log(`\nSource: ${source}, sets per size: ${trials}; gap = excess over ${'the exact optimum (n ≤ ' + EXACT_MAX_STOPS + ') or the best found order'}`);
console.log('points | method                | mean gap, % | max gap, % | optimal, % | mean time, ms');
for (const n of SIZES) {
  for (const method of METHODS) {
    const sel = rows.filter((r) => r.n === n && r.method === method);
    if (!sel.length) continue;
    console.log(
      [
        String(n).padStart(6),
        method.padEnd(21),
        mean(sel.map((r) => r.gapPercent)).toFixed(2).padStart(11),
        Math.max(...sel.map((r) => r.gapPercent)).toFixed(2).padStart(10),
        ((sel.filter((r) => r.optimal).length / sel.length) * 100).toFixed(0).padStart(10),
        mean(sel.map((r) => r.timeMs)).toFixed(3).padStart(13),
      ].join(' | ')
    );
  }
}
if (useOsrm) {
  const ratios = rows.filter((r) => r.method === 'current').map((r) => r.roadToStraight!);
  console.log(`\nRoad / straight-line length of the best route: mean ${mean(ratios).toFixed(3)}, min ${Math.min(...ratios).toFixed(3)}, max ${Math.max(...ratios).toFixed(3)}`);
}
console.log(`\nSaved ${rows.length} rows to ${file}`);
process.exit(0);
