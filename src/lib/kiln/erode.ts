import type { PolyMesh } from "./lowpoly";

/**
 * Terrain erosion for arbitrary triangle meshes.
 *
 * Thermal erosion relaxes slopes steeper than a talus angle by moving height
 * from the uphill vertex to its neighbour. Hydraulic erosion sums how much
 * water drains through each vertex (rainfall routed to the steepest downhill
 * neighbour) and carves channels where flow and slope are high, depositing a
 * little of the spoil on the vertex downstream.
 *
 * Only Y changes, so triangle count, topology and XZ layout are preserved and
 * the result exports exactly like the source mesh.
 */

export const ERODE_MODES = ["thermal", "hydraulic", "both"] as const;
export type ErodeMode = (typeof ERODE_MODES)[number];

export function isErodeMode(value: unknown): value is ErodeMode {
  return value === "thermal" || value === "hydraulic" || value === "both";
}

export interface ErodeOptions {
  mode?: string;
  iterations?: number;
  talus?: number;
  strength?: number;
  flow?: number;
  smooth?: number;
}

export interface ErodeResult {
  mesh?: PolyMesh;
  error?: string;
}

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function buildNeighbours(mesh: PolyMesh, count: number): number[][] {
  const neighbours: number[][] = Array.from({ length: count }, () => []);
  const seen = new Set<number>();
  const link = (a: number, b: number) => {
    if (a === b) return;
    const key = a < b ? a * count + b : b * count + a;
    if (seen.has(key)) return;
    seen.add(key);
    neighbours[a].push(b);
    neighbours[b].push(a);
  };
  for (let t = 0; t + 2 < mesh.indices.length; t += 3) {
    const a = mesh.indices[t];
    const b = mesh.indices[t + 1];
    const c = mesh.indices[t + 2];
    link(a, b);
    link(b, c);
    link(c, a);
  }
  return neighbours;
}

function thermalPass(
  positions: Float32Array,
  neighbours: number[][],
  count: number,
  limit: number,
  strength: number,
): void {
  const delta = new Float32Array(count);
  for (let i = 0; i < count; i += 1) {
    const iy = positions[i * 3 + 1];
    for (const j of neighbours[i]) {
      if (j < i) continue;
      const dy = iy - positions[j * 3 + 1];
      const dx = positions[i * 3] - positions[j * 3];
      const dz = positions[i * 3 + 2] - positions[j * 3 + 2];
      const distance = Math.hypot(dx, dz);
      if (distance < 1e-6) continue;
      const slope = dy / distance;
      if (Math.abs(slope) <= limit) continue;
      const move = (Math.abs(slope) - limit) * distance * 0.5 * strength;
      if (slope > 0) {
        delta[i] -= move;
        delta[j] += move;
      } else {
        delta[i] += move;
        delta[j] -= move;
      }
    }
  }
  for (let i = 0; i < count; i += 1) positions[i * 3 + 1] += delta[i];
}

function hydraulicPass(
  positions: Float32Array,
  neighbours: number[][],
  count: number,
  relief: number,
  depthFraction: number,
): void {
  const order = Array.from({ length: count }, (_, index) => index).sort((a, b) => {
    const diff = positions[b * 3 + 1] - positions[a * 3 + 1];
    return diff !== 0 ? diff : a - b;
  });
  const flow = new Float32Array(count).fill(1);
  const receiver = new Int32Array(count).fill(-1);
  for (const i of order) {
    const y = positions[i * 3 + 1];
    let best = -1;
    let bestY = y;
    for (const j of neighbours[i]) {
      const candidate = positions[j * 3 + 1];
      if (candidate < bestY - 1e-9) {
        best = j;
        bestY = candidate;
      }
    }
    receiver[i] = best;
    if (best >= 0) flow[best] += flow[i];
  }
  let maxFlow = 1;
  for (let i = 0; i < count; i += 1) maxFlow = Math.max(maxFlow, flow[i]);
  const heights = new Float32Array(count);
  for (let i = 0; i < count; i += 1) heights[i] = positions[i * 3 + 1];
  const delta = new Float32Array(count);
  const depth = depthFraction * relief;
  for (const i of order) {
    const j = receiver[i];
    if (j < 0) continue;
    const drop = heights[i] - heights[j];
    if (drop <= 1e-9) continue;
    const distance = Math.hypot(
      positions[i * 3] - positions[j * 3],
      positions[i * 3 + 2] - positions[j * 3 + 2],
    );
    const slope = distance < 1e-6 ? 1 : drop / distance;
    const carve = depth * Math.pow(flow[i] / maxFlow, 0.65) * Math.min(1, slope / 0.6);
    if (carve < 1e-9) continue;
    delta[i] -= carve;
    delta[j] += carve * 0.35;
  }
  for (let i = 0; i < count; i += 1) positions[i * 3 + 1] += delta[i];
}

function smoothPass(positions: Float32Array, neighbours: number[][], count: number, passes: number): void {
  if (passes <= 0) return;
  const factor = 0.25;
  for (let pass = 0; pass < passes; pass += 1) {
    const heights = new Float32Array(count);
    for (let i = 0; i < count; i += 1) heights[i] = positions[i * 3 + 1];
    for (let i = 0; i < count; i += 1) {
      const list = neighbours[i];
      if (!list.length) continue;
      let total = 0;
      for (const j of list) total += heights[j];
      positions[i * 3 + 1] += (total / list.length - heights[i]) * factor;
    }
  }
}

export function erodeMesh(mesh: PolyMesh, options: ErodeOptions = {}): ErodeResult {
  const count = Math.floor(mesh.positions.length / 3);
  if (count < 4 || mesh.indices.length < 3) {
    return { error: "meshwick_erode needs a mesh with at least four vertices and one face" };
  }
  const mode = isErodeMode(options.mode) ? options.mode : "both";
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 1; i < mesh.positions.length; i += 3) {
    minY = Math.min(minY, mesh.positions[i]);
    maxY = Math.max(maxY, mesh.positions[i]);
  }
  const relief = maxY - minY;
  if (relief < 1e-6) return { error: "meshwick_erode needs a mesh with height relief" };

  const positions = Float32Array.from(mesh.positions);
  const neighbours = buildNeighbours(mesh, count);
  const iterations = Math.round(clampNumber(options.iterations, 1, 12, 3));
  const talus = (clampNumber(options.talus, 5, 60, 32) * Math.PI) / 180;
  const strength = clampNumber(options.strength, 0.05, 1, 0.35);
  const depthFraction = clampNumber(options.flow, 0, 0.3, 0.08);
  const smooth = Math.round(clampNumber(options.smooth, 0, 5, 1));

  if (mode === "thermal" || mode === "both") {
    const limit = Math.tan(talus);
    for (let pass = 0; pass < iterations; pass += 1) {
      thermalPass(positions, neighbours, count, limit, strength);
    }
  }
  if (mode === "hydraulic" || mode === "both") {
    hydraulicPass(positions, neighbours, count, relief, depthFraction);
  }
  smoothPass(positions, neighbours, count, smooth);

  for (let i = 1; i < positions.length; i += 3) {
    if (!Number.isFinite(positions[i])) return { error: "meshwick_erode produced a non-finite height" };
  }
  return { mesh: { ...mesh, positions: Array.from(positions) } };
}
