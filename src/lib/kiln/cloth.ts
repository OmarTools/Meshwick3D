import { MAX_POLY_TRIANGLES, type PolyMesh } from "./lowpoly";

/**
 * Cloth drape over an existing mesh.
 *
 * A mass-spring grid falls under gravity while its structural, shear and bend
 * constraints relax, and particles are pushed out of a vertical height field
 * sampled from the target triangles. Vertical collision is what makes this
 * cheap enough to run on the main thread: it cannot tuck cloth under an
 * overhang, but it settles convincingly over convex props, terrain and tables.
 */

export interface DrapeOptions {
  size?: number;
  resolution?: number;
  steps?: number;
  stiffness?: number;
  thickness?: number;
  seed?: number;
}

export interface DrapeResult {
  mesh?: PolyMesh;
  error?: string;
}

const GRAVITY = 9.80665;
const DT = 1 / 60;
const DAMPING = 0.985;
const FRICTION = 0.55;
const MAX_RESOLUTION = 40;

interface Collider {
  minX: number;
  minZ: number;
  cell: number;
  cols: number;
  rows: number;
  buckets: number[][];
  tris: Float64Array;
}

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function buildCollider(mesh: PolyMesh, pad: number): Collider | null {
  const triangles = Math.floor(mesh.indices.length / 3);
  if (!triangles) return null;
  const tris = new Float64Array(triangles * 9);
  let minX = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxZ = -Infinity;
  for (let t = 0; t < triangles; t += 1) {
    const offset = t * 9;
    for (let corner = 0; corner < 3; corner += 1) {
      const vertex = mesh.indices[t * 3 + corner];
      const p = vertex * 3;
      tris[offset + corner * 3] = mesh.positions[p];
      tris[offset + corner * 3 + 1] = mesh.positions[p + 1];
      tris[offset + corner * 3 + 2] = mesh.positions[p + 2];
      minX = Math.min(minX, mesh.positions[p]);
      maxX = Math.max(maxX, mesh.positions[p]);
      minZ = Math.min(minZ, mesh.positions[p + 2]);
      maxZ = Math.max(maxZ, mesh.positions[p + 2]);
    }
  }
  const span = Math.max(maxX - minX, maxZ - minZ, 1e-4);
  const cell = Math.max(span / Math.max(8, Math.min(64, Math.ceil(Math.sqrt(triangles)))), 1e-4);
  const minXp = minX - pad;
  const minZp = minZ - pad;
  const cols = Math.max(1, Math.ceil((maxX - minX + pad * 2) / cell));
  const rows = Math.max(1, Math.ceil((maxZ - minZ + pad * 2) / cell));
  const buckets: number[][] = Array.from({ length: cols * rows }, () => []);
  for (let t = 0; t < triangles; t += 1) {
    const o = t * 9;
    const tx0 = Math.min(tris[o], tris[o + 3], tris[o + 6]);
    const tx1 = Math.max(tris[o], tris[o + 3], tris[o + 6]);
    const tz0 = Math.min(tris[o + 2], tris[o + 5], tris[o + 8]);
    const tz1 = Math.max(tris[o + 2], tris[o + 5], tris[o + 8]);
    const i0 = Math.min(cols - 1, Math.max(0, Math.floor((tx0 - minXp) / cell)));
    const i1 = Math.min(cols - 1, Math.max(0, Math.floor((tx1 - minXp) / cell)));
    const j0 = Math.min(rows - 1, Math.max(0, Math.floor((tz0 - minZp) / cell)));
    const j1 = Math.min(rows - 1, Math.max(0, Math.floor((tz1 - minZp) / cell)));
    for (let j = j0; j <= j1; j += 1) {
      for (let i = i0; i <= i1; i += 1) buckets[j * cols + i].push(t);
    }
  }
  return { minX: minXp, minZ: minZp, cell, cols, rows, buckets, tris };
}

function surfaceAt(collider: Collider, x: number, z: number): number {
  const i = Math.floor((x - collider.minX) / collider.cell);
  const j = Math.floor((z - collider.minZ) / collider.cell);
  if (i < 0 || j < 0 || i >= collider.cols || j >= collider.rows) return -Infinity;
  let best = -Infinity;
  for (const triangle of collider.buckets[j * collider.cols + i]) {
    const o = triangle * 9;
    const ax = collider.tris[o];
    const ay = collider.tris[o + 1];
    const az = collider.tris[o + 2];
    const bx = collider.tris[o + 3];
    const by = collider.tris[o + 4];
    const bz = collider.tris[o + 5];
    const cx = collider.tris[o + 6];
    const cy = collider.tris[o + 7];
    const cz = collider.tris[o + 8];
    const v0x = bx - ax;
    const v0z = bz - az;
    const v1x = cx - ax;
    const v1z = cz - az;
    const denominator = v0x * v1z - v1x * v0z;
    if (Math.abs(denominator) < 1e-12) continue;
    const wx = x - ax;
    const wz = z - az;
    const u = (wx * v1z - v1x * wz) / denominator;
    const v = (v0x * wz - wx * v0z) / denominator;
    if (u < -1e-6 || v < -1e-6 || u + v > 1 + 1e-6) continue;
    const y = ay + u * (by - ay) + v * (cy - ay);
    if (y > best) best = y;
  }
  return best;
}

export function drapeMesh(mesh: PolyMesh, options: DrapeOptions = {}): DrapeResult {
  if (!mesh.indices.length) return { error: "meshwick_drape needs a target mesh with faces" };

  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < mesh.positions.length; i += 3) {
    minX = Math.min(minX, mesh.positions[i]);
    maxX = Math.max(maxX, mesh.positions[i]);
    minZ = Math.min(minZ, mesh.positions[i + 2]);
    maxZ = Math.max(maxZ, mesh.positions[i + 2]);
    maxY = Math.max(maxY, mesh.positions[i + 1]);
  }
  const spanX = maxX - minX;
  const spanZ = maxZ - minZ;
  const maxResolution = Math.min(
    MAX_RESOLUTION,
    Math.floor(Math.sqrt((MAX_POLY_TRIANGLES * 0.95) / 4)),
  );
  const resolution = Math.round(clampNumber(options.resolution, 4, maxResolution, 20));
  const size = clampNumber(options.size, 0.1, 20, Math.max(spanX, spanZ) * 1.8 + 0.1);
  const steps = Math.round(clampNumber(options.steps, 10, 600, 150));
  const stiffness = clampNumber(options.stiffness, 0.1, 1, 0.7);
  const thickness = clampNumber(options.thickness, 0.001, 0.2, 0.012);
  const seed = Math.round(clampNumber(options.seed, 0, 2 ** 31, 5));
  const spacing = size / resolution;
  const relax = 1 + Math.round(stiffness * 4);
  const collider = buildCollider(mesh, spacing + thickness);
  if (!collider) return { error: "meshwick_drape needs a target mesh with faces" };

  const side = resolution + 1;
  const count = side * side;
  const startX = (minX + maxX) / 2 - size / 2;
  const startZ = (minZ + maxZ) / 2 - size / 2;
  const startY = maxY + Math.max(0.15, size * 0.3);
  const pos = new Float32Array(count * 3);
  const prev = new Float32Array(count * 3);
  let state = seed >>> 0;
  const random = () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
  for (let j = 0; j < side; j += 1) {
    for (let i = 0; i < side; i += 1) {
      const p = (j * side + i) * 3;
      pos[p] = startX + i * spacing + (random() - 0.5) * spacing * 1e-3;
      pos[p + 1] = startY;
      pos[p + 2] = startZ + j * spacing + (random() - 0.5) * spacing * 1e-3;
      prev[p] = pos[p];
      prev[p + 1] = pos[p + 1];
      prev[p + 2] = pos[p + 2];
    }
  }

  // Start the supported part already on the surface. Projecting instead of
  // dropping it removes a wasted fall and stops thin targets from being
  // tunnelled through before the first collision pass.
  for (let p = 0; p < count; p += 1) {
    const o = p * 3;
    const surface = surfaceAt(collider, pos[o], pos[o + 2]);
    if (surface === -Infinity) continue;
    pos[o + 1] = surface + thickness;
    prev[o + 1] = pos[o + 1];
  }

  const from: number[] = [];
  const to: number[] = [];
  const rest: number[] = [];
  const weight: number[] = [];
  const link = (a: number, b: number, length: number, stiffnessWeight: number) => {
    from.push(a);
    to.push(b);
    rest.push(length);
    weight.push(stiffnessWeight);
  };
  for (let j = 0; j < side; j += 1) {
    for (let i = 0; i < side; i += 1) {
      const a = j * side + i;
      if (i + 1 < side) link(a, a + 1, spacing, 1);
      if (j + 1 < side) link(a, a + side, spacing, 1);
      if (i + 1 < side && j + 1 < side) {
        link(a, a + side + 1, spacing * Math.SQRT2, 1);
        link(a + 1, a + side, spacing * Math.SQRT2, 1);
      }
      if (i + 2 < side) link(a, a + 2, spacing * 2, 0.5);
      if (j + 2 < side) link(a, a + side * 2, spacing * 2, 0.5);
    }
  }

  const gravity = GRAVITY * DT * DT;
  const floor = thickness;
  for (let step = 0; step < steps; step += 1) {
    for (let p = 0; p < count; p += 1) {
      const o = p * 3;
      const vx = (pos[o] - prev[o]) * DAMPING;
      const vy = (pos[o + 1] - prev[o + 1]) * DAMPING;
      const vz = (pos[o + 2] - prev[o + 2]) * DAMPING;
      prev[o] = pos[o];
      prev[o + 1] = pos[o + 1];
      prev[o + 2] = pos[o + 2];
      pos[o] += vx;
      pos[o + 1] += vy - gravity;
      pos[o + 2] += vz;
    }
    for (let pass = 0; pass < relax; pass += 1) {
      for (let c = 0; c < from.length; c += 1) {
        const a = from[c] * 3;
        const b = to[c] * 3;
        const dx = pos[b] - pos[a];
        const dy = pos[b + 1] - pos[a + 1];
        const dz = pos[b + 2] - pos[a + 2];
        const length = Math.hypot(dx, dy, dz);
        if (length < 1e-9) continue;
        const correction = ((length - rest[c]) / length) * 0.5 * weight[c];
        pos[a] += dx * correction;
        pos[a + 1] += dy * correction;
        pos[a + 2] += dz * correction;
        pos[b] -= dx * correction;
        pos[b + 1] -= dy * correction;
        pos[b + 2] -= dz * correction;
      }
      for (let p = 0; p < count; p += 1) {
        const o = p * 3;
        const surface = surfaceAt(collider, pos[o], pos[o + 2]);
        if (surface > -Infinity) {
          const limit = surface + thickness;
          // Snap particles sitting on or barely above the surface, not only
          // those that have sunk into it. Otherwise a supported corner pulled
          // upward by a falling neighbour hovers just above the lid forever.
          if (pos[o + 1] < limit + spacing * 0.5) {
            pos[o + 1] = limit;
            prev[o + 1] = limit;
            prev[o] = pos[o] - (pos[o] - prev[o]) * (1 - FRICTION);
            prev[o + 2] = pos[o + 2] - (pos[o + 2] - prev[o + 2]) * (1 - FRICTION);
          }
          continue;
        }
        if (pos[o + 1] < floor) {
          pos[o + 1] = floor;
          prev[o + 1] = floor;
          prev[o] = pos[o] - (pos[o] - prev[o]) * (1 - FRICTION);
          prev[o + 2] = pos[o + 2] - (pos[o + 2] - prev[o + 2]) * (1 - FRICTION);
        }
      }
    }
  }

  const indices: number[] = [];
  for (let j = 0; j < resolution; j += 1) {
    for (let i = 0; i < resolution; i += 1) {
      const a = j * side + i;
      const b = a + 1;
      const c = a + side + 1;
      const d = a + side;
      indices.push(a, c, b, a, d, c);
      indices.push(a, b, c, a, c, d);
    }
  }
  return { mesh: { positions: Array.from(pos), indices } };
}
