import { MAX_POLY_TRIANGLES, MAX_POLY_VERTICES, type PolyMesh } from "./lowpoly";

const EPS = 1e-6;

export const SHATTER_STYLES = ["radial", "slab", "voronoi"] as const;

export type ShatterStyle = (typeof SHATTER_STYLES)[number];

export function isShatterStyle(value: unknown): value is ShatterStyle {
  return typeof value === "string" && (SHATTER_STYLES as readonly string[]).includes(value);
}

export type CutOptions = { axis?: "x" | "y" | "z"; offset?: number; cap?: boolean };
export type ShatterOptions = { style?: ShatterStyle; pieces?: number; axis?: "x" | "y" | "z"; seed?: number; cap?: boolean };
export type FractureResult = { pieces: PolyMesh[] } | { error: string };

type Vec = [number, number, number];
type Segment = { a: Vec; b: Vec; ca: Vec; cb: Vec };

function dot(a: Vec, b: Vec): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function axisVector(axis: "x" | "y" | "z"): Vec {
  return axis === "x" ? [1, 0, 0] : axis === "y" ? [0, 1, 0] : [0, 0, 1];
}

function axisIndex(axis: "x" | "y" | "z"): 0 | 1 | 2 {
  return axis === "x" ? 0 : axis === "y" ? 1 : 2;
}

function perpendicular(axis: "x" | "y" | "z"): [Vec, Vec] {
  if (axis === "x") return [[0, 1, 0], [0, 0, 1]];
  if (axis === "z") return [[1, 0, 0], [0, 1, 0]];
  return [[1, 0, 0], [0, 0, 1]];
}

function bounds(positions: readonly number[]): { min: Vec; max: Vec } {
  const min: Vec = [Infinity, Infinity, Infinity];
  const max: Vec = [-Infinity, -Infinity, -Infinity];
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

function averageColor(mesh: PolyMesh): Vec {
  const colors = mesh.colors;
  if (!colors || colors.length < mesh.positions.length) return [0.72, 0.72, 0.72];
  let r = 0;
  let g = 0;
  let b = 0;
  const count = mesh.positions.length / 3;
  for (let v = 0; v < count; v += 1) {
    r += colors[v * 3] ?? 0;
    g += colors[v * 3 + 1] ?? 0;
    b += colors[v * 3 + 2] ?? 0;
  }
  return [r / count, g / count, b / count];
}

function tooBig(mesh: PolyMesh): boolean {
  return mesh.positions.length / 3 > MAX_POLY_VERTICES || mesh.indices.length / 3 > MAX_POLY_TRIANGLES;
}

const QUANT = 1e5;

function keyOf(point: Vec): string {
  return `${Math.round(point[0] * QUANT)},${Math.round(point[1] * QUANT)},${Math.round(point[2] * QUANT)}`;
}

function pushVertex(positions: number[], colors: number[], color: Vec, point: Vec): number {
  const index = positions.length / 3;
  positions.push(point[0], point[1], point[2]);
  colors.push(color[0], color[1], color[2]);
  return index;
}

/** Close the hole a clip leaves by chaining its cut segments into rings. */
function capSegments(
  segments: Segment[],
  positions: number[],
  colors: number[],
  indices: number[],
  outward: Vec,
  fill: Vec,
): void {
  const at = new Map<string, number[]>();
  segments.forEach((segment, index) => {
    for (const point of [segment.a, segment.b]) {
      const key = keyOf(point);
      const list = at.get(key);
      if (list) list.push(index);
      else at.set(key, [index]);
    }
  });
  const used = new Set<number>();
  for (let start = 0; start < segments.length; start += 1) {
    if (used.has(start)) continue;
    const first = segments[start];
    if (keyOf(first.a) === keyOf(first.b)) continue;
    const startKey = keyOf(first.a);
    const loop: Vec[] = [first.a, first.b];
    used.add(start);
    let cursor = first.b;
    let closed = false;
    for (let guard = 0; guard <= segments.length; guard += 1) {
      if (keyOf(cursor) === startKey) {
        closed = true;
        break;
      }
      const list = at.get(keyOf(cursor)) ?? [];
      const next = list.find((index) => !used.has(index));
      if (next === undefined) break;
      used.add(next);
      const segment = segments[next];
      cursor = keyOf(segment.a) === keyOf(cursor) ? segment.b : segment.a;
      loop.push(cursor);
    }
    if (!closed) continue;
    // The walk pushes the closing point again; a ring must list each corner once.
    if (loop.length > 1 && keyOf(loop[loop.length - 1]) === startKey) loop.pop();
    if (loop.length < 3) continue;

    // Orient the ring so the cap faces away from the kept half-space.
    let nx = 0;
    let ny = 0;
    let nz = 0;
    for (let i = 0; i < loop.length; i += 1) {
      const p = loop[i];
      const q = loop[(i + 1) % loop.length];
      nx += (p[1] - q[1]) * (p[2] + q[2]);
      ny += (p[2] - q[2]) * (p[0] + q[0]);
      nz += (p[0] - q[0]) * (p[1] + q[1]);
    }
    const ring = dot([nx, ny, nz], outward) < 0 ? [...loop].reverse() : loop;
    let cx = 0;
    let cy = 0;
    let cz = 0;
    for (const point of ring) {
      cx += point[0];
      cy += point[1];
      cz += point[2];
    }
    const center = pushVertex(positions, colors, fill, [cx / ring.length, cy / ring.length, cz / ring.length]);
    const rim = ring.map((point) => pushVertex(positions, colors, fill, point));
    for (let i = 0; i < rim.length; i += 1) {
      indices.push(center, rim[i], rim[(i + 1) % rim.length]);
    }
  }
}

/** Clip a triangle soup to one side of a plane, capping the cut if asked. */
function clipByPlane(mesh: PolyMesh, normal: Vec, distance: number, keep: 1 | -1, cap: boolean): PolyMesh {
  const source = mesh.positions;
  const sourceColors = mesh.colors && mesh.colors.length >= source.length ? mesh.colors : null;
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const segments: Segment[] = [];
  const fill = averageColor(mesh);
  const colorAt = (vertex: number): Vec =>
    sourceColors ? [sourceColors[vertex * 3], sourceColors[vertex * 3 + 1], sourceColors[vertex * 3 + 2]] : [1, 1, 1];

  for (let t = 0; t + 2 < mesh.indices.length; t += 3) {
    const ids = [mesh.indices[t], mesh.indices[t + 1], mesh.indices[t + 2]];
    const points: Vec[] = ids.map((vertex) => [source[vertex * 3], source[vertex * 3 + 1], source[vertex * 3 + 2]]);
    const rgb = ids.map(colorAt);
    const dist = points.map((point) => keep * (dot(point, normal) - distance));
    if (dist[0] >= -EPS && dist[1] >= -EPS && dist[2] >= -EPS) {
      indices.push(
        pushVertex(positions, colors, rgb[0], points[0]),
        pushVertex(positions, colors, rgb[1], points[1]),
        pushVertex(positions, colors, rgb[2], points[2]),
      );
      continue;
    }
    if (dist[0] <= EPS && dist[1] <= EPS && dist[2] <= EPS) continue;

    const polygon: Array<{ point: Vec; color: Vec }> = [];
    const cuts: Array<{ point: Vec; color: Vec }> = [];
    for (let i = 0; i < 3; i += 1) {
      const j = (i + 1) % 3;
      if (dist[i] >= -EPS) polygon.push({ point: points[i], color: rgb[i] });
      const crossing = (dist[i] > EPS && dist[j] < -EPS) || (dist[i] < -EPS && dist[j] > EPS);
      if (!crossing) continue;
      const f = dist[i] / (dist[i] - dist[j]);
      const point: Vec = [
        points[i][0] + (points[j][0] - points[i][0]) * f,
        points[i][1] + (points[j][1] - points[i][1]) * f,
        points[i][2] + (points[j][2] - points[i][2]) * f,
      ];
      const color: Vec = [
        rgb[i][0] + (rgb[j][0] - rgb[i][0]) * f,
        rgb[i][1] + (rgb[j][1] - rgb[i][1]) * f,
        rgb[i][2] + (rgb[j][2] - rgb[i][2]) * f,
      ];
      polygon.push({ point, color });
      cuts.push({ point, color });
    }
    if (polygon.length < 3) continue;
    const base = pushVertex(positions, colors, polygon[0].color, polygon[0].point);
    for (let i = 1; i + 1 < polygon.length; i += 1) {
      indices.push(
        base,
        pushVertex(positions, colors, polygon[i].color, polygon[i].point),
        pushVertex(positions, colors, polygon[i + 1].color, polygon[i + 1].point),
      );
    }
    if (cuts.length === 2) {
      segments.push({ a: cuts[0].point, b: cuts[1].point, ca: cuts[0].color, cb: cuts[1].color });
    }
  }

  if (cap && segments.length) {
    capSegments(segments, positions, colors, indices, [normal[0] * keep, normal[1] * keep, normal[2] * keep], fill);
  }
  return sourceColors ? { positions, indices, colors } : { positions, indices };
}

export function cutMesh(mesh: PolyMesh, options: CutOptions = {}): FractureResult {
  const axis = options.axis ?? "y";
  const index = axisIndex(axis);
  const { min, max } = bounds(mesh.positions);
  if (max[index] - min[index] <= 1e-4) return { error: "that mesh is flat along the cut axis" };
  const plane = (min[index] + max[index]) / 2 + (options.offset ?? 0);
  if (plane <= min[index] + 1e-3 || plane >= max[index] - 1e-3) {
    return { error: `the cut plane misses the mesh (${axis} spans ${min[index].toFixed(2)} to ${max[index].toFixed(2)})` };
  }
  const normal = axisVector(axis);
  const cap = options.cap !== false;
  const pieces = [
    clipByPlane(mesh, normal, plane, 1, cap),
    clipByPlane(mesh, normal, plane, -1, cap),
  ].filter((piece) => piece.indices.length >= 3);
  if (pieces.length < 2) return { error: "the cut produced an empty piece" };
  if (pieces.some(tooBig)) return { error: "a cut piece would exceed the mesh cap" };
  return { pieces };
}

function slabPieces(mesh: PolyMesh, axis: "x" | "y" | "z", count: number, cap: boolean): PolyMesh[] {
  const index = axisIndex(axis);
  const normal = axisVector(axis);
  const { min, max } = bounds(mesh.positions);
  const span = max[index] - min[index];
  const pieces: PolyMesh[] = [];
  for (let slice = 0; slice < count; slice += 1) {
    let piece = mesh;
    const low = min[index] + (span * slice) / count;
    const high = min[index] + (span * (slice + 1)) / count;
    if (slice > 0) piece = clipByPlane(piece, normal, low, 1, cap);
    if (slice < count - 1) piece = clipByPlane(piece, normal, high, -1, cap);
    if (piece.indices.length >= 3) pieces.push(piece);
  }
  return pieces;
}

function radialPieces(mesh: PolyMesh, axis: "x" | "y" | "z", count: number, cap: boolean): PolyMesh[] {
  const { min, max } = bounds(mesh.positions);
  const center: Vec = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
  const [u, v] = perpendicular(axis);
  if (count === 2) {
    const normal: Vec = [u[0], u[1], u[2]];
    const distance = dot(center, normal);
    return [
      clipByPlane(mesh, normal, distance, 1, cap),
      clipByPlane(mesh, normal, distance, -1, cap),
    ].filter((piece) => piece.indices.length >= 3);
  }
  const pieces: PolyMesh[] = [];
  for (let wedge = 0; wedge < count; wedge += 1) {
    const a = (Math.PI * 2 * wedge) / count;
    const b = (Math.PI * 2 * (wedge + 1)) / count;
    const first: Vec = [
      u[0] * Math.cos(a) + v[0] * Math.sin(a),
      u[1] * Math.cos(a) + v[1] * Math.sin(a),
      u[2] * Math.cos(a) + v[2] * Math.sin(a),
    ];
    const second: Vec = [
      u[0] * Math.cos(b) + v[0] * Math.sin(b),
      u[1] * Math.cos(b) + v[1] * Math.sin(b),
      u[2] * Math.cos(b) + v[2] * Math.sin(b),
    ];
    let piece = clipByPlane(mesh, first, dot(center, first), 1, cap);
    piece = clipByPlane(piece, second, dot(center, second), -1, cap);
    if (piece.indices.length >= 3) pieces.push(piece);
  }
  return pieces;
}

function makeRandom(seed: number): () => number {
  let state = (Math.round(seed) || 1) >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function voronoiPieces(mesh: PolyMesh, count: number, seed: number, cap: boolean): PolyMesh[] {
  const { min, max } = bounds(mesh.positions);
  const random = makeRandom(seed || 7);
  const sites: Vec[] = [];
  for (let i = 0; i < count; i += 1) {
    sites.push([
      min[0] + (max[0] - min[0]) * (0.15 + random() * 0.7),
      min[1] + (max[1] - min[1]) * (0.15 + random() * 0.7),
      min[2] + (max[2] - min[2]) * (0.15 + random() * 0.7),
    ]);
  }
  const pieces: PolyMesh[] = [];
  for (let i = 0; i < sites.length; i += 1) {
    let piece = mesh;
    for (let j = 0; j < sites.length && piece.indices.length >= 3; j += 1) {
      if (i === j) continue;
      const dx = sites[j][0] - sites[i][0];
      const dy = sites[j][1] - sites[i][1];
      const dz = sites[j][2] - sites[i][2];
      const length = Math.hypot(dx, dy, dz);
      if (length < 1e-6) continue;
      const normal: Vec = [dx / length, dy / length, dz / length];
      const middle: Vec = [
        (sites[i][0] + sites[j][0]) / 2,
        (sites[i][1] + sites[j][1]) / 2,
        (sites[i][2] + sites[j][2]) / 2,
      ];
      piece = clipByPlane(piece, normal, dot(middle, normal), -1, cap);
    }
    if (piece.indices.length >= 3) pieces.push(piece);
  }
  return pieces;
}

export function shatterMesh(mesh: PolyMesh, options: ShatterOptions = {}): FractureResult {
  const { min, max } = bounds(mesh.positions);
  if (max[0] - min[0] <= 1e-4 && max[1] - min[1] <= 1e-4 && max[2] - min[2] <= 1e-4) {
    return { error: "that mesh has no volume to shatter" };
  }
  const style = options.style ?? "radial";
  const count = Math.max(2, Math.min(12, Math.round(options.pieces ?? 6)));
  const axis = options.axis ?? "y";
  const cap = options.cap !== false;
  const pieces =
    style === "slab"
      ? slabPieces(mesh, axis, count, cap)
      : style === "voronoi"
        ? voronoiPieces(mesh, count, Math.round(options.seed ?? 7), cap)
        : radialPieces(mesh, axis, count, cap);
  if (pieces.length < 2) return { error: "the shatter produced only one piece; try another style or more pieces" };
  if (pieces.some(tooBig)) return { error: "a shard would exceed the mesh cap; use fewer pieces" };
  return { pieces };
}
