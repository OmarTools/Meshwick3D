/**
 * Quadric error metric decimation (Garland & Heckbert, simplified).
 *
 * Each vertex accumulates the quadric of its incident face planes. Collapsing
 * an edge to the point that minimises the combined quadric removes the least
 * visible geometry first, so a 50% reduction keeps the silhouette. Boundary
 * vertices get a penalty so open edges do not collapse inward.
 */

import type { PolyMesh } from "./lowpoly";

export type DecimateOptions = {
  /** Keep this fraction of triangles, 0.02 to 0.98. Default 0.5. */
  ratio?: number;
  /** Absolute triangle target; overrides ratio. */
  target?: number;
};

export type DecimateResult = { mesh: PolyMesh; collapsed: number } | { error: string };

type Item = { cost: number; a: number; b: number; sa: number; sb: number };

function quadricPlane(quad: Float64Array, offset: number, a: number[], b: number[], c: number[], weight: number) {
  const abx = b[0] - a[0];
  const aby = b[1] - a[1];
  const abz = b[2] - a[2];
  const acx = c[0] - a[0];
  const acy = c[1] - a[1];
  const acz = c[2] - a[2];
  let nx = aby * acz - abz * acy;
  let ny = abz * acx - abx * acz;
  let nz = abx * acy - aby * acx;
  const length = Math.hypot(nx, ny, nz);
  if (length < 1e-9) return;
  nx /= length;
  ny /= length;
  nz /= length;
  const d = -(nx * a[0] + ny * a[1] + nz * a[2]);
  const plane = [nx, ny, nz, d];
  for (let i = 0; i < 4; i += 1) {
    for (let j = 0; j < 4; j += 1) quad[offset + i * 4 + j] += weight * plane[i] * plane[j];
  }
}

function compareCost(a: Item, b: Item): number {
  return a.cost - b.cost;
}

export function decimateMesh(mesh: PolyMesh, options: DecimateOptions = {}): DecimateResult {
  const sourceTris = mesh.indices.length / 3;
  if (sourceTris < 8) return { error: "decimate needs at least 8 triangles" };
  const ratio = Math.min(0.98, Math.max(0.02, typeof options.ratio === "number" ? options.ratio : 0.5));
  const requested =
    typeof options.target === "number" && Number.isFinite(options.target) ? Math.round(options.target) : Math.round(sourceTris * ratio);
  if (requested >= sourceTris) return { error: `this mesh already has ${sourceTris} triangles` };
  const target = Math.max(4, Math.min(sourceTris - 1, requested));

  const count = mesh.positions.length / 3;
  const positions = [...mesh.positions];
  const colors = mesh.colors ? [...mesh.colors] : null;
  const indices = [...mesh.indices];
  const alive = new Uint8Array(count).fill(1);
  const boundary = new Uint8Array(count);
  const quadrics = new Float64Array(count * 16);
  const stamps = new Uint32Array(count);

  for (let t = 0; t + 2 < indices.length; t += 3) {
    const ia = indices[t];
    const ib = indices[t + 1];
    const ic = indices[t + 2];
    const a = [positions[ia * 3], positions[ia * 3 + 1], positions[ia * 3 + 2]];
    const b = [positions[ib * 3], positions[ib * 3 + 1], positions[ib * 3 + 2]];
    const c = [positions[ic * 3], positions[ic * 3 + 1], positions[ic * 3 + 2]];
    quadricPlane(quadrics, ia * 16, a, b, c, 1);
    quadricPlane(quadrics, ib * 16, a, b, c, 1);
    quadricPlane(quadrics, ic * 16, a, b, c, 1);
  }

  const neighbours: Set<number>[] = Array.from({ length: count }, () => new Set<number>());
  const edgeUse = new Map<number, number>();
  const key = (a: number, b: number) => (a < b ? a * count + b : b * count + a);
  for (let t = 0; t + 2 < indices.length; t += 3) {
    const tri = [indices[t], indices[t + 1], indices[t + 2]];
    for (let e = 0; e < 3; e += 1) {
      const a = tri[e];
      const b = tri[(e + 1) % 3];
      neighbours[a].add(b);
      neighbours[b].add(a);
      const k = key(a, b);
      edgeUse.set(k, (edgeUse.get(k) ?? 0) + 1);
    }
  }
  for (const [k, uses] of edgeUse) {
    if (uses !== 1) continue;
    const a = Math.floor(k / count);
    const b = k % count;
    boundary[a] = 1;
    boundary[b] = 1;
  }

  const heap: Item[] = [];
  const push = (item: Item) => {
    heap.push(item);
    let i = heap.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (compareCost(heap[parent], heap[i]) <= 0) break;
      [heap[parent], heap[i]] = [heap[i], heap[parent]];
      i = parent;
    }
  };
  const pop = (): Item | undefined => {
    if (!heap.length) return undefined;
    const top = heap[0];
    const last = heap.pop() as Item;
    if (heap.length) {
      heap[0] = last;
      let i = 0;
      for (;;) {
        const left = i * 2 + 1;
        const right = left + 1;
        let small = i;
        if (left < heap.length && compareCost(heap[left], heap[small]) < 0) small = left;
        if (right < heap.length && compareCost(heap[right], heap[small]) < 0) small = right;
        if (small === i) break;
        [heap[small], heap[i]] = [heap[i], heap[small]];
        i = small;
      }
    }
    return top;
  };

  const costOf = (a: number, b: number): number => {
    const ax = positions[a * 3];
    const ay = positions[a * 3 + 1];
    const az = positions[a * 3 + 2];
    const bx = positions[b * 3];
    const by = positions[b * 3 + 1];
    const bz = positions[b * 3 + 2];
    const mx = (ax + bx) / 2;
    const my = (ay + by) / 2;
    const mz = (az + bz) / 2;
    const best = Math.min(
      quadricCostSum(quadrics, a, b, mx, my, mz),
      quadricCostSum(quadrics, a, b, ax, ay, az),
      quadricCostSum(quadrics, a, b, bx, by, bz),
    );
    return boundary[a] || boundary[b] ? best * 12 : best;
  };

  const pushEdge = (a: number, b: number) => {
    if (!alive[a] || !alive[b]) return;
    push({ cost: costOf(a, b), a, b, sa: stamps[a], sb: stamps[b] });
  };

  for (const k of edgeUse.keys()) {
    const a = Math.floor(k / count);
    const b = k % count;
    if (a > b) continue;
    pushEdge(a, b);
  }

  let triangles = sourceTris;
  let collapsed = 0;
  // Stale heap entries (invalidated by a stamp change) burn iterations, so the
  // guard is generous rather than proportional to the collapse count.
  let guard = sourceTris * 20 + 64;
  while (triangles > target && guard > 0) {
    guard -= 1;
    if (!heap.length) {
      // Lazy invalidation can drain the heap while collapses remain, so rebuild
      // the candidate list from the live adjacency instead of stopping early.
      let added = 0;
      for (let v = 0; v < count; v += 1) {
        if (!alive[v]) continue;
        for (const nb of neighbours[v]) {
          if (v >= nb) continue;
          pushEdge(v, nb);
          added += 1;
        }
      }
      if (!added) break;
    }
    const item = pop();
    if (!item) break;
    const { a, b } = item;
    if (!alive[a] || !alive[b]) continue;
    if (item.sa !== stamps[a] || item.sb !== stamps[b]) continue;
    if (!neighbours[a].has(b)) continue;

    const ax = positions[a * 3];
    const ay = positions[a * 3 + 1];
    const az = positions[a * 3 + 2];
    const bx = positions[b * 3];
    const by = positions[b * 3 + 1];
    const bz = positions[b * 3 + 2];
    const midpoint: [number, number, number] = [(ax + bx) / 2, (ay + by) / 2, (az + bz) / 2];
    const placeAt = (x: number, y: number, z: number) => quadricCostSum(quadrics, a, b, x, y, z);
    const candidates: [number, number, number][] = [
      [ax, ay, az],
      [bx, by, bz],
      midpoint,
    ];
    let bestPoint = midpoint;
    let bestCost = Infinity;
    for (const point of candidates) {
      const cost = placeAt(point[0], point[1], point[2]);
      if (cost < bestCost) {
        bestCost = cost;
        bestPoint = point;
      }
    }
    positions[a * 3] = bestPoint[0];
    positions[a * 3 + 1] = bestPoint[1];
    positions[a * 3 + 2] = bestPoint[2];
    if (colors) {
      for (let channel = 0; channel < 3; channel += 1) {
        colors[a * 3 + channel] = (colors[a * 3 + channel] + colors[b * 3 + channel]) / 2;
      }
    }
    for (let i = 0; i < 16; i += 1) quadrics[a * 16 + i] += quadrics[b * 16 + i];
    boundary[a] = boundary[a] || boundary[b] ? 1 : 0;

    for (const nb of neighbours[b]) {
      if (nb === a) continue;
      neighbours[a].add(nb);
      neighbours[nb].delete(b);
      neighbours[nb].add(a);
    }
    neighbours[a].delete(b);
    neighbours[b].clear();

    for (let t = 0; t + 2 < indices.length; t += 3) {
      if (indices[t] < 0) continue;
      let touched = false;
      for (let e = 0; e < 3; e += 1) {
        if (indices[t + e] === b) {
          indices[t + e] = a;
          touched = true;
        }
      }
      if (!touched) continue;
      const ia = indices[t];
      const ib = indices[t + 1];
      const ic = indices[t + 2];
      if (ia === ib || ib === ic || ia === ic) {
        indices[t] = -1;
        triangles -= 1;
      }
    }

    alive[b] = 0;
    stamps[a] = (stamps[a] + 1) >>> 0;
    collapsed += 1;
    for (const nb of neighbours[a]) pushEdge(nb < a ? nb : a, nb < a ? a : nb);
  }

  const live: number[] = [];
  for (let t = 0; t + 2 < indices.length; t += 3) {
    if (indices[t] < 0) continue;
    if (indices[t] === indices[t + 1] || indices[t + 1] === indices[t + 2] || indices[t] === indices[t + 2]) continue;
    live.push(indices[t], indices[t + 1], indices[t + 2]);
  }
  if (live.length < 12) return { error: "decimation collapsed the mesh away" };

  const remap = new Int32Array(count).fill(-1);
  const outPositions: number[] = [];
  const outColors: number[] | undefined = colors ? [] : undefined;
  for (const index of live) {
    if (remap[index] >= 0) continue;
    remap[index] = outPositions.length / 3;
    outPositions.push(positions[index * 3], positions[index * 3 + 1], positions[index * 3 + 2]);
    if (colors && outColors) outColors.push(colors[index * 3], colors[index * 3 + 1], colors[index * 3 + 2]);
  }
  const outIndices = live.map((index) => remap[index]);
  return {
    mesh: { positions: outPositions, indices: outIndices, ...(outColors ? { colors: outColors } : {}) },
    collapsed,
  };
}

function quadricCostSum(quadrics: Float64Array, a: number, b: number, x: number, y: number, z: number): number {
  const p = [x, y, z, 1];
  let total = 0;
  for (let i = 0; i < 4; i += 1) {
    let row = 0;
    for (let j = 0; j < 4; j += 1) {
      row += (quadrics[a * 16 + i * 4 + j] + quadrics[b * 16 + i * 4 + j]) * p[j];
    }
    total += p[i] * row;
  }
  return Math.max(0, total);
}
