/**
 * Order of stops for a closed route depot -> stops -> depot (travelling salesman problem with a fixed start).
 * Index 0 of the matrix is the depot, 1..n are the stops; an order is a permutation of 1..n.
 * The matrix may be asymmetric (one-way streets), so tour costs are always computed in the travel direction.
 */

export type Matrix = number[][];
export type OptimizationMethod = 'current' | 'nearest_neighbour' | 'two_opt' | 'two_opt_or_opt' | 'exact';

export interface MethodResult {
  method: OptimizationMethod;
  order: number[];
  cost: number;
  timeMs: number;
}

/** Largest number of stops solved exactly: Held–Karp needs O(2^n · n^2) time and O(2^n · n) memory. */
export const EXACT_MAX_STOPS = 12;
const EPS = 1e-9;

export function tourCost(m: Matrix, order: number[]) {
  if (order.length === 0) return 0;
  let cost = m[0][order[0]];
  for (let i = 1; i < order.length; i++) cost += m[order[i - 1]][order[i]];
  return cost + m[order[order.length - 1]][0];
}

/** Greedy construction: from the depot always go to the closest stop not visited yet. O(n^2). */
export function nearestNeighbour(m: Matrix) {
  const n = m.length - 1;
  const left = new Set(Array.from({ length: n }, (_, i) => i + 1));
  const order: number[] = [];
  let current = 0;
  while (left.size) {
    let best = -1;
    for (const j of left) if (best === -1 || m[current][j] < m[current][best]) best = j;
    order.push(best);
    left.delete(best);
    current = best;
  }
  return order;
}

/**
 * 2-opt local search: reverse a segment of the order whenever that shortens the tour, until no reversal helps.
 * For an asymmetric matrix the reversed segment changes its own cost too, so the whole tour is re-evaluated.
 */
export function twoOpt(m: Matrix, start: number[]) {
  let order = [...start];
  let best = tourCost(m, order);
  let improved = true;
  while (improved) {
    improved = false;
    for (let i = 0; i < order.length - 1; i++) {
      for (let k = i + 1; k < order.length; k++) {
        const candidate = [...order.slice(0, i), ...order.slice(i, k + 1).reverse(), ...order.slice(k + 1)];
        const cost = tourCost(m, candidate);
        if (cost < best - EPS) {
          order = candidate;
          best = cost;
          improved = true;
        }
      }
    }
  }
  return order;
}

/**
 * Or-opt move: take a segment of 1–3 consecutive stops and insert it elsewhere (as is or reversed).
 * It finds improvements that a single reversal can't, which matters on asymmetric road matrices.
 */
function orOptPass(m: Matrix, order: number[], best: number) {
  for (let len = 1; len <= Math.min(3, order.length - 1); len++) {
    for (let i = 0; i + len <= order.length; i++) {
      const segment = order.slice(i, i + len);
      const rest = [...order.slice(0, i), ...order.slice(i + len)];
      for (let pos = 0; pos <= rest.length; pos++) {
        if (pos === i) continue;
        for (const piece of len > 1 ? [segment, [...segment].reverse()] : [segment]) {
          const candidate = [...rest.slice(0, pos), ...piece, ...rest.slice(pos)];
          const cost = tourCost(m, candidate);
          if (cost < best - EPS) return { order: candidate, cost };
        }
      }
    }
  }
  return null;
}

/** Local search alternating 2-opt and Or-opt moves until neither shortens the tour. */
export function twoOptOrOpt(m: Matrix, start: number[]) {
  let order = twoOpt(m, start);
  let best = tourCost(m, order);
  for (;;) {
    const moved = orOptPass(m, order, best);
    if (!moved) return order;
    order = twoOpt(m, moved.order);
    best = tourCost(m, order);
  }
}

/** Held–Karp dynamic programming: the optimal order for up to EXACT_MAX_STOPS stops. */
export function exact(m: Matrix) {
  const n = m.length - 1;
  if (n === 0) return [];
  if (n > EXACT_MAX_STOPS) throw new Error(`Exact search supports up to ${EXACT_MAX_STOPS} stops`);
  const full = 1 << n;
  // dp[mask][j]: shortest path from the depot through the stops in mask, ending at stop j (bit j-1)
  const dp = Array.from({ length: full }, () => new Float64Array(n).fill(Infinity));
  const parent = Array.from({ length: full }, () => new Int8Array(n).fill(-1));
  for (let j = 0; j < n; j++) dp[1 << j][j] = m[0][j + 1];
  for (let mask = 1; mask < full; mask++) {
    for (let j = 0; j < n; j++) {
      if (!(mask & (1 << j)) || dp[mask][j] === Infinity) continue;
      for (let k = 0; k < n; k++) {
        if (mask & (1 << k)) continue;
        const next = mask | (1 << k);
        const cost = dp[mask][j] + m[j + 1][k + 1];
        if (cost < dp[next][k]) {
          dp[next][k] = cost;
          parent[next][k] = j;
        }
      }
    }
  }
  let last = 0;
  for (let j = 1; j < n; j++) if (dp[full - 1][j] + m[j + 1][0] < dp[full - 1][last] + m[last + 1][0]) last = j;
  const order: number[] = [];
  let mask = full - 1;
  let j = last;
  while (j !== -1) {
    order.push(j + 1);
    const prev = parent[mask][j];
    mask &= ~(1 << j);
    j = prev;
  }
  return order.reverse();
}

function timed(method: OptimizationMethod, m: Matrix, fn: () => number[]): MethodResult {
  const t = performance.now();
  const order = fn();
  return { method, order, cost: tourCost(m, order), timeMs: performance.now() - t };
}

/**
 * Runs every method on the same matrix: the given order, nearest neighbour, nearest neighbour + 2-opt,
 * nearest neighbour + 2-opt + Or-opt and, for small routes, the exact optimum.
 * Local searches start from the nearest neighbour order; their time includes building it.
 */
export function compareMethods(m: Matrix, currentOrder: number[]) {
  const results: MethodResult[] = [timed('current', m, () => currentOrder)];
  const nn = timed('nearest_neighbour', m, () => nearestNeighbour(m));
  results.push(nn);
  for (const [method, search] of [
    ['two_opt', twoOpt],
    ['two_opt_or_opt', twoOptOrOpt],
  ] as const) {
    const r = timed(method, m, () => search(m, nn.order));
    r.timeMs += nn.timeMs;
    results.push(r);
  }
  if (m.length - 1 <= EXACT_MAX_STOPS) results.push(timed('exact', m, () => exact(m)));
  return results;
}
