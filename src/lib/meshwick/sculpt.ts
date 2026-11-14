import { decimateMesh } from "./decimate";
import { MAX_POLY_TRIANGLES, MAX_POLY_VERTICES, type PolyMesh } from "./lowpoly";

export const SCULPT_OPS = ["subdivide", "smooth", "inflate", "bend", "taper", "twist", "spherify", "crumple", "melt", "hammer", "decimate", "solidify", "flatten"] as const;

export type SculptOp = (typeof SCULPT_OPS)[number];

export function isSculptOp(value: unknown): value is SculptOp {
  return typeof value === "string" && (SCULPT_OPS as readonly string[]).includes(value);
}

export type SculptOptions = {
  op: SculptOp;
  /** Metres for inflate and crumple, degrees for bend and twist, -1..1 for taper, 0..1 for spherify. */
  amount?: number;
  levels?: number;
  iterations?: number;
  axis?: "x" | "y" | "z";
  seed?: number;
  pin?: "none" | "base";
  /** Subdivide only: relax the finer mesh once so it reads as curved instead of faceted. */
  smooth?: boolean;
  /** Hammer only: local strike point. Defaults to the top centre of the mesh. */
  at?: [number, number, number];
  /** Hammer only: strike radius in metres. Defaults to a third of the footprint. */
  radius?: number;
  /** Decimate only: fraction of triangles to keep, 0.02 to 0.98. Default 0.5. */
  ratio?: number;
  /** Decimate only: absolute triangle target, which overrides ratio. */
  target?: number;
  /** Flatten only: where the plane sits in the axis bounds, 0 (bottom) to 1 (top). Default 0. */
  offset?: number;
  /** Melt only: seal the melted surface into a closed shell. */
  resolidify?: boolean;
  /** Melt resolidify shell thickness in metres. Defaults to a quarter of the melt amount. */
  thickness?: number;
};

export type SculptResult = { mesh: PolyMesh } | { error: string };

const DEFAULT_AMOUNT: Record<SculptOp, number> = {
  subdivide: 0,
  smooth: 0,
  inflate: 0.03,
  bend: 25,
  taper: -0.25,
  twist: 30,
  spherify: 0.35,
  crumple: 0.03,
  melt: 0.18,
  hammer: 0.12,
  decimate: 0.5,
  solidify: 0.04,
  flatten: 0.6,
};

type Box = { min: [number, number, number]; max: [number, number, number] };

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}

function numberOr(value: number | undefined, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function boxOf(positions: readonly number[]): Box {
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i + 2 < positions.length; i += 3) {
    for (let axis = 0; axis < 3; axis += 1) {
      const value = positions[i + axis];
      if (value < min[axis]) min[axis] = value;
      if (value > max[axis]) max[axis] = value;
    }
  }
  if (!Number.isFinite(min[0])) return { min: [0, 0, 0], max: [0, 0, 0] };
  return { min, max };
}

/** Area-weighted smooth normals, so inflate follows the shape instead of the winding. */
function vertexNormals(positions: readonly number[], indices: readonly number[]): Float32Array {
  const count = positions.length / 3;
  const normals = new Float32Array(count * 3);
  for (let t = 0; t + 2 < indices.length; t += 3) {
    const a = indices[t] * 3;
    const b = indices[t + 1] * 3;
    const c = indices[t + 2] * 3;
    const abx = positions[b] - positions[a];
    const aby = positions[b + 1] - positions[a + 1];
    const abz = positions[b + 2] - positions[a + 2];
    const acx = positions[c] - positions[a];
    const acy = positions[c + 1] - positions[a + 1];
    const acz = positions[c + 2] - positions[a + 2];
    const nx = aby * acz - abz * acy;
    const ny = abz * acx - abx * acz;
    const nz = abx * acy - aby * acx;
    for (const offset of [a, b, c]) {
      normals[offset] += nx;
      normals[offset + 1] += ny;
      normals[offset + 2] += nz;
    }
  }
  for (let v = 0; v < count; v += 1) {
    const i = v * 3;
    const length = Math.hypot(normals[i], normals[i + 1], normals[i + 2]) || 1;
    normals[i] /= length;
    normals[i + 1] /= length;
    normals[i + 2] /= length;
  }
  return normals;
}

function adjacency(count: number, indices: readonly number[]): number[][] {
  const sets: Array<Set<number>> = Array.from({ length: count }, () => new Set<number>());
  const link = (a: number, b: number) => {
    if (a === b) return;
    sets[a].add(b);
    sets[b].add(a);
  };
  for (let t = 0; t + 2 < indices.length; t += 3) {
    link(indices[t], indices[t + 1]);
    link(indices[t + 1], indices[t + 2]);
    link(indices[t + 2], indices[t]);
  }
  return sets.map((set) => [...set]);
}

/** Taubin λ/μ passes: Laplacian relaxation that does not shrink the model. */
function taubin(positions: readonly number[], neighbours: readonly number[][], iterations: number, lambda: number, mu: number): number[] {
  let current = [...positions];
  const count = positions.length / 3;
  const pass = (source: number[], factor: number): number[] => {
    const next = [...source];
    for (let v = 0; v < count; v += 1) {
      const list = neighbours[v];
      if (!list || !list.length) continue;
      let ax = 0;
      let ay = 0;
      let az = 0;
      for (const n of list) {
        ax += source[n * 3];
        ay += source[n * 3 + 1];
        az += source[n * 3 + 2];
      }
      const i = v * 3;
      next[i] = source[i] + (ax / list.length - source[i]) * factor;
      next[i + 1] = source[i + 1] + (ay / list.length - source[i + 1]) * factor;
      next[i + 2] = source[i + 2] + (az / list.length - source[i + 2]) * factor;
    }
    return next;
  };
  for (let step = 0; step < iterations; step += 1) {
    current = pass(pass(current, lambda), mu);
  }
  return current;
}

/** Midpoint split that keeps every original vertex at its own index, then adds shared edge midpoints. */
function subdivideOnce(mesh: PolyMesh): PolyMesh {
  const source = mesh.positions;
  const sourceColors = mesh.colors && mesh.colors.length >= source.length ? mesh.colors : null;
  const positions = [...source];
  const colors = sourceColors ? [...sourceColors] : null;
  const midpoints = new Map<string, number>();
  const midpoint = (a: number, b: number): number => {
    const key = a < b ? `${a},${b}` : `${b},${a}`;
    const hit = midpoints.get(key);
    if (hit !== undefined) return hit;
    const index = positions.length / 3;
    positions.push(
      (source[a * 3] + source[b * 3]) / 2,
      (source[a * 3 + 1] + source[b * 3 + 1]) / 2,
      (source[a * 3 + 2] + source[b * 3 + 2]) / 2,
    );
    if (colors && sourceColors) {
      colors.push(
        (sourceColors[a * 3] + sourceColors[b * 3]) / 2,
        (sourceColors[a * 3 + 1] + sourceColors[b * 3 + 1]) / 2,
        (sourceColors[a * 3 + 2] + sourceColors[b * 3 + 2]) / 2,
      );
    }
    midpoints.set(key, index);
    return index;
  };
  const indices: number[] = [];
  for (let t = 0; t + 2 < mesh.indices.length; t += 3) {
    const a = mesh.indices[t];
    const b = mesh.indices[t + 1];
    const c = mesh.indices[t + 2];
    const ab = midpoint(a, b);
    const bc = midpoint(b, c);
    const ca = midpoint(c, a);
    indices.push(a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca);
  }
  return { positions, indices, ...(colors ? { colors } : {}) };
}

/** Seeded 3D value noise in [-1, 1], quantised to cells so crumple reads as dents rather than static. */
function cellNoise(x: number, y: number, z: number, seed: number): number {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 1442695041) ^ Math.imul(seed, 1013904223);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return ((h >>> 0) % 20001) / 10000 - 1;
}

export function sculptMesh(mesh: PolyMesh, options: SculptOptions): SculptResult {
  if (mesh.positions.length < 9 || mesh.indices.length < 3) return { error: "that mesh has no triangles to sculpt" };
  const amount = numberOr(options.amount, DEFAULT_AMOUNT[options.op]);
  const positions = [...mesh.positions];
  const indices = [...mesh.indices];
  const colors = mesh.colors ? [...mesh.colors] : undefined;
  const sourceMask = mesh.mask && mesh.mask.length === positions.length / 3 ? mesh.mask : null;
  const weightAt = (vertex: number) => (sourceMask ? clamp(sourceMask[vertex] ?? 1, 0, 1) : 1);

  const finish = (next: PolyMesh): SculptResult => {
    // Keep a painted mask only when the vertex order survives the operation.
    const shaped = sourceMask && next.positions.length === positions.length ? { ...next, mask: sourceMask } : next;
    const verts = shaped.positions.length / 3;
    const tris = shaped.indices.length / 3;
    if (verts > MAX_POLY_VERTICES) {
      return { error: `that would need ${verts.toLocaleString()} vertices; the cap is ${MAX_POLY_VERTICES.toLocaleString()}` };
    }
    if (tris > MAX_POLY_TRIANGLES) {
      return { error: `that would need ${tris.toLocaleString()} triangles; the cap is ${MAX_POLY_TRIANGLES.toLocaleString()}` };
    }
    return { mesh: shaped };
  };

  if (options.op === "subdivide") {
    const levels = Math.round(clamp(numberOr(options.levels, 1), 1, 2));
    let current: PolyMesh = { positions, indices, ...(colors ? { colors } : {}) };
    for (let level = 0; level < levels; level += 1) current = subdivideOnce(current);
    if (options.smooth) {
      const neighbours = adjacency(current.positions.length / 3, current.indices);
      current = { ...current, positions: taubin(current.positions, neighbours, 1, 0.35, -0.37) };
    }
    return finish(current);
  }

  if (options.op === "solidify") {
    const thickness = clamp(amount, 0.001, 1);
    const verts = positions.length / 3;
    if (verts * 2 > MAX_POLY_VERTICES || (indices.length / 3) * 2 > MAX_POLY_TRIANGLES) {
      return { error: `a shell of that mesh would need ${verts * 2} vertices; the cap is ${MAX_POLY_VERTICES}` };
    }
    const normals = vertexNormals(positions, indices);
    const outer = [...positions];
    const inner = [...positions];
    for (let i = 0; i < positions.length; i += 3) {
      outer[i] = positions[i] + normals[i] * thickness * 0.5;
      outer[i + 1] = positions[i + 1] + normals[i + 1] * thickness * 0.5;
      outer[i + 2] = positions[i + 2] + normals[i + 2] * thickness * 0.5;
      inner[i] = positions[i] - normals[i] * thickness * 0.5;
      inner[i + 1] = positions[i + 1] - normals[i + 1] * thickness * 0.5;
      inner[i + 2] = positions[i + 2] - normals[i + 2] * thickness * 0.5;
    }
    const shellPositions = [...outer, ...inner];
    const shellColors = colors ? [...colors, ...colors] : undefined;
    const shellIndices: number[] = [];
    const edgeUse = new Map<number, number>();
    const edgeKey = (a: number, b: number) => (a < b ? a * verts + b : b * verts + a);
    for (let t = 0; t + 2 < indices.length; t += 3) {
      const a = indices[t];
      const b = indices[t + 1];
      const c = indices[t + 2];
      shellIndices.push(a, b, c, a + verts, c + verts, b + verts);
      for (let e = 0; e < 3; e += 1) {
        const from = indices[t + e];
        const to = indices[t + ((e + 1) % 3)];
        const k = edgeKey(from, to);
        edgeUse.set(k, (edgeUse.get(k) ?? 0) + 1);
      }
    }
    // Open edges get a rim, so a shelled plane or sheet is watertight.
    for (let t = 0; t + 2 < indices.length; t += 3) {
      for (let e = 0; e < 3; e += 1) {
        const a = indices[t + e];
        const b = indices[t + ((e + 1) % 3)];
        if ((edgeUse.get(edgeKey(a, b)) ?? 0) !== 1) continue;
        shellIndices.push(a, a + verts, b + verts, a, b + verts, b);
      }
    }
    return finish({ positions: shellPositions, indices: shellIndices, ...(shellColors ? { colors: shellColors } : {}) });
  }

  if (options.op === "flatten") {
    const axis = options.axis === "x" ? 0 : options.axis === "z" ? 2 : 1;
    const factor = 1 - clamp(amount, 0, 1);
    let low = Infinity;
    let high = -Infinity;
    for (let i = 0; i < positions.length; i += 3) {
      low = Math.min(low, positions[i + axis]);
      high = Math.max(high, positions[i + axis]);
    }
    const plane = low + (high - low) * clamp(numberOr(options.offset, 0), 0, 1);
    for (let v = 0; v < positions.length / 3; v += 1) {
      const i = v * 3 + axis;
      const source = positions[i];
      positions[i] = source + (plane + (source - plane) * factor - source) * weightAt(v);
    }
    return finish({ positions, indices, ...(colors ? { colors } : {}) });
  }

  if (options.op === "decimate") {
    const reduced = decimateMesh({ positions, indices, ...(colors ? { colors } : {}) }, {
      ratio: options.ratio,
      target: options.target,
    });
    if ("error" in reduced) return reduced;
    return finish(reduced.mesh);
  }

  const box = boxOf(positions);
  const size: [number, number, number] = [box.max[0] - box.min[0], box.max[1] - box.min[1], box.max[2] - box.min[2]];
  const center: [number, number, number] = [
    (box.min[0] + box.max[0]) / 2,
    (box.min[1] + box.max[1]) / 2,
    (box.min[2] + box.max[2]) / 2,
  ];
  const height = size[1] || 1;

  if (options.op === "smooth") {
    const iterations = Math.round(clamp(numberOr(options.iterations, 2), 1, 20));
    const relaxed = taubin(positions, adjacency(positions.length / 3, indices), iterations, 0.5, -0.53);
    const blended = [...relaxed];
    for (let v = 0; v < positions.length / 3; v += 1) {
      const weight = weightAt(v);
      const i = v * 3;
      blended[i] = positions[i] + (relaxed[i] - positions[i]) * weight;
      blended[i + 1] = positions[i + 1] + (relaxed[i + 1] - positions[i + 1]) * weight;
      blended[i + 2] = positions[i + 2] + (relaxed[i + 2] - positions[i + 2]) * weight;
    }
    return finish({ positions: blended, indices, ...(colors ? { colors } : {}) });
  }

  if (options.op === "inflate") {
    const normals = vertexNormals(positions, indices);
    const strength = clamp(amount, -2, 2);
    const pin = options.pin === "base";
    for (let v = 0; v < positions.length / 3; v += 1) {
      const i = v * 3;
      const yNorm = (positions[i + 1] - box.min[1]) / height;
      const weight = (pin ? clamp((yNorm - 0.02) / 0.28, 0, 1) : 1) * weightAt(v);
      positions[i] += normals[i] * strength * weight;
      positions[i + 1] += normals[i + 1] * strength * weight;
      positions[i + 2] += normals[i + 2] * strength * weight;
    }
    return finish({ positions, indices, ...(colors ? { colors } : {}) });
  }

  if (options.op === "bend") {
    const radians = (clamp(amount, -180, 180) * Math.PI) / 180;
    const axis = options.axis === "x" ? "x" : "z";
    for (let v = 0; v < positions.length / 3; v += 1) {
      const i = v * 3;
      const weight = weightAt(v);
      const t = (positions[i + 1] - box.min[1]) / height;
      const angle = radians * t;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const ox = positions[i];
      const oy = positions[i + 1];
      const oz = positions[i + 2];
      if (axis === "z") {
        const dx = ox - center[0];
        const dy = oy - box.min[1];
        positions[i] = ox + (center[0] + dx * cos - dy * sin - ox) * weight;
        positions[i + 1] = oy + (box.min[1] + dx * sin + dy * cos - oy) * weight;
      } else {
        const dy = oy - box.min[1];
        const dz = oz - center[2];
        positions[i + 1] = oy + (box.min[1] + dy * cos - dz * sin - oy) * weight;
        positions[i + 2] = oz + (center[2] + dy * sin + dz * cos - oz) * weight;
      }
    }
    return finish({ positions, indices, ...(colors ? { colors } : {}) });
  }

  if (options.op === "twist") {
    const radians = (clamp(amount, -360, 360) * Math.PI) / 180;
    for (let v = 0; v < positions.length / 3; v += 1) {
      const i = v * 3;
      const weight = weightAt(v);
      const t = (positions[i + 1] - box.min[1]) / height;
      const angle = radians * t;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const ox = positions[i];
      const oz = positions[i + 2];
      const dx = ox - center[0];
      const dz = oz - center[2];
      positions[i] = ox + (center[0] + dx * cos - dz * sin - ox) * weight;
      positions[i + 2] = oz + (center[2] + dx * sin + dz * cos - oz) * weight;
    }
    return finish({ positions, indices, ...(colors ? { colors } : {}) });
  }

  if (options.op === "taper") {
    const strength = clamp(amount, -0.9, 2);
    for (let v = 0; v < positions.length / 3; v += 1) {
      const i = v * 3;
      const weight = weightAt(v);
      const t = (positions[i + 1] - box.min[1]) / height;
      const scale = 1 + strength * t;
      const ox = positions[i];
      const oz = positions[i + 2];
      positions[i] = ox + (center[0] + (ox - center[0]) * scale - ox) * weight;
      positions[i + 2] = oz + (center[2] + (oz - center[2]) * scale - oz) * weight;
    }
    return finish({ positions, indices, ...(colors ? { colors } : {}) });
  }

  if (options.op === "spherify") {
    const k = clamp(amount, 0, 1);
    let radius = 0;
    for (let i = 0; i < positions.length; i += 3) {
      radius = Math.max(radius, Math.hypot(positions[i] - center[0], positions[i + 1] - center[1], positions[i + 2] - center[2]));
    }
    if (radius <= 0) return { error: "that mesh has no volume to spherify" };
    for (let v = 0; v < positions.length / 3; v += 1) {
      const i = v * 3;
      const weight = weightAt(v) * k;
      const dx = positions[i] - center[0];
      const dy = positions[i + 1] - center[1];
      const dz = positions[i + 2] - center[2];
      const length = Math.hypot(dx, dy, dz) || 1;
      positions[i] += ((center[0] + (dx / length) * radius) - positions[i]) * weight;
      positions[i + 1] += ((center[1] + (dy / length) * radius) - positions[i + 1]) * weight;
      positions[i + 2] += ((center[2] + (dz / length) * radius) - positions[i + 2]) * weight;
    }
    return finish({ positions, indices, ...(colors ? { colors } : {}) });
  }

  if (options.op === "melt") {
    const strength = clamp(amount, -1, 1);
    const seed = Math.round(numberOr(options.seed, 3));
    const cell = Math.max(0.02, height / 12);
    for (let v = 0; v < positions.length / 3; v += 1) {
      const i = v * 3;
      const weight = weightAt(v);
      const t = clamp((positions[i + 1] - box.min[1]) / height, 0, 1);
      const noise = cellNoise(
        Math.floor(positions[i] / cell),
        Math.floor(positions[i + 1] / cell),
        Math.floor(positions[i + 2] / cell),
        seed,
      );
      // Sag grows with height, and the mass slumps outward as it falls.
      positions[i + 1] -= strength * Math.pow(t, 1.6) * (1 + 0.25 * noise) * weight;
      positions[i] += (positions[i] - center[0]) * Math.abs(strength) * 0.12 * t * weight;
      positions[i + 2] += (positions[i + 2] - center[2]) * Math.abs(strength) * 0.12 * t * weight;
      // Drips: uneven spikes pulled down from the lowest rim.
      if (strength > 0 && t < 0.22 && noise > 0.15) {
        const falloff = 1 - t / 0.22;
        positions[i + 1] -= strength * 0.5 * falloff * (0.4 + 0.6 * noise) * weight;
      }
    }
    if (options.resolidify === true) {
      const thickness = clamp(numberOr(options.thickness, Math.max(0.01, Math.abs(amount) * 0.25)), 0.005, 1);
      return sculptMesh(
        { positions, indices, ...(colors ? { colors } : {}) },
        { op: "solidify", amount: thickness },
      );
    }
    return finish({ positions, indices, ...(colors ? { colors } : {}) });
  }

  if (options.op === "hammer") {
    const depth = clamp(amount, -0.5, 0.5);
    const fallbackRadius = Math.max(0.12, Math.min(size[0] || height, size[2] || height) * 0.35);
    const radius = clamp(numberOr(options.radius, fallbackRadius), 0.02, 5);
    const at: [number, number, number] = options.at ?? [center[0], box.max[1], center[2]];
    const normals = vertexNormals(positions, indices);
    for (let v = 0; v < positions.length / 3; v += 1) {
      const i = v * 3;
      const distance = Math.hypot(positions[i] - at[0], positions[i + 1] - at[1], positions[i + 2] - at[2]);
      if (distance > radius * 1.6) continue;
      const weight = weightAt(v);
      if (distance <= radius) {
        // Push into the surface with a squared falloff so the centre dents deepest.
        const push = depth * Math.pow(1 - distance / radius, 2) * weight;
        positions[i] -= normals[i] * push;
        positions[i + 1] -= normals[i + 1] * push;
        positions[i + 2] -= normals[i + 2] * push;
      } else {
        // Lip around the strike, the way sheet metal bulges at a dent edge.
        const rim = (distance - radius) / (radius * 0.6);
        const lift = depth * 0.22 * (1 - rim) * (1 - rim) * weight;
        positions[i] += normals[i] * lift;
        positions[i + 1] += normals[i + 1] * lift;
        positions[i + 2] += normals[i + 2] * lift;
      }
    }
    return finish({ positions, indices, ...(colors ? { colors } : {}) });
  }

  // crumple: seeded dents along the normals, in cells so repeated passes build up detail.
  const normals = vertexNormals(positions, indices);
  const strength = numberOr(options.amount, DEFAULT_AMOUNT.crumple);
  const seed = Math.round(numberOr(options.seed, 1));
  const cell = Math.max(0.02, height / 18);
  for (let v = 0; v < positions.length / 3; v += 1) {
    const i = v * 3;
    const noise = cellNoise(
      Math.floor(positions[i] / cell),
      Math.floor(positions[i + 1] / cell),
      Math.floor(positions[i + 2] / cell),
      seed,
    );
    const offset = strength * noise * weightAt(v);
    positions[i] += normals[i] * offset;
    positions[i + 1] += normals[i + 1] * offset;
    positions[i + 2] += normals[i + 2] * offset;
  }
  return finish({ positions, indices, ...(colors ? { colors } : {}) });
}
