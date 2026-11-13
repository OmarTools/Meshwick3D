import { worldMesh } from "./boolean";
import type { PolyMesh } from "./lowpoly";
import type { SceneNode, Vec3 } from "./types";

/**
 * Rule-based vertex painting: height, slope, value noise, or per-vertex
 * variation. Rules read the node's world-space geometry so a rotated or moved
 * mesh paints by what the viewer sees, while colours land on the local vertex
 * order (so rigs, UVs and palettes stay valid).
 */

export const PAINT_RULES = ["height", "slope", "noise", "variation"] as const;
export type PaintRule = (typeof PAINT_RULES)[number];

export function isPaintRule(value: unknown): value is PaintRule {
  return value === "height" || value === "slope" || value === "noise" || value === "variation";
}

export interface PaintOptions {
  rule?: string;
  from?: string;
  to?: string;
  seed?: number;
  scale?: number;
}

export interface PaintResult {
  mesh?: PolyMesh;
  error?: string;
}

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export function hexToRgb(value: string): Vec3 {
  const clean = value.trim().replace(/^#/, "");
  const full = clean.length === 3 ? clean.split("").map((part) => part + part).join("") : clean;
  if (full.length !== 6 || !/^[0-9a-f]{6}$/i.test(full)) return [0.8, 0.8, 0.8];
  const number = Number.parseInt(full, 16);
  return [((number >> 16) & 255) / 255, ((number >> 8) & 255) / 255, (number & 255) / 255];
}

function smooth(t: number): number {
  return t * t * (3 - 2 * t);
}

function hash3(x: number, y: number, z: number, seed: number): number {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 1274126177) ^ Math.imul(seed, 2654435761);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

function valueNoise(x: number, y: number, z: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const zi = Math.floor(z);
  const tx = smooth(x - xi);
  const ty = smooth(y - yi);
  const tz = smooth(z - zi);
  const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
  const c000 = hash3(xi, yi, zi, seed);
  const c100 = hash3(xi + 1, yi, zi, seed);
  const c010 = hash3(xi, yi + 1, zi, seed);
  const c110 = hash3(xi + 1, yi + 1, zi, seed);
  const c001 = hash3(xi, yi, zi + 1, seed);
  const c101 = hash3(xi + 1, yi, zi + 1, seed);
  const c011 = hash3(xi, yi + 1, zi + 1, seed);
  const c111 = hash3(xi + 1, yi + 1, zi + 1, seed);
  const x00 = lerp(c000, c100, tx);
  const x10 = lerp(c010, c110, tx);
  const x01 = lerp(c001, c101, tx);
  const x11 = lerp(c011, c111, tx);
  return lerp(lerp(x00, x10, ty), lerp(x01, x11, ty), tz);
}

function vertexNormals(mesh: PolyMesh, count: number): Vec3[] {
  const normals: Vec3[] = Array.from({ length: count }, () => [0, 0, 0] as Vec3);
  for (let i = 0; i + 2 < mesh.indices.length; i += 3) {
    const a = mesh.indices[i] * 3;
    const b = mesh.indices[i + 1] * 3;
    const c = mesh.indices[i + 2] * 3;
    const ux = mesh.positions[b] - mesh.positions[a];
    const uy = mesh.positions[b + 1] - mesh.positions[a + 1];
    const uz = mesh.positions[b + 2] - mesh.positions[a + 2];
    const vx = mesh.positions[c] - mesh.positions[a];
    const vy = mesh.positions[c + 1] - mesh.positions[a + 1];
    const vz = mesh.positions[c + 2] - mesh.positions[a + 2];
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    for (const vertex of [mesh.indices[i], mesh.indices[i + 1], mesh.indices[i + 2]]) {
      normals[vertex][0] += nx;
      normals[vertex][1] += ny;
      normals[vertex][2] += nz;
    }
  }
  for (const normal of normals) {
    const length = Math.hypot(normal[0], normal[1], normal[2]);
    if (length > 1e-12) {
      normal[0] /= length;
      normal[1] /= length;
      normal[2] /= length;
    }
  }
  return normals;
}

export function paintMesh(node: SceneNode, options: PaintOptions = {}): PaintResult {
  if (!node.mesh || !node.mesh.indices.length) return { error: "meshwick_paint_rule needs a mesh with faces" };
  const world = worldMesh(node);
  if (!world) return { error: "meshwick_paint_rule needs a mesh with faces" };
  const rule = isPaintRule(options.rule) ? options.rule : "height";
  const from = hexToRgb(typeof options.from === "string" ? options.from : "#4a6b3a");
  const to = hexToRgb(typeof options.to === "string" ? options.to : "#d8c9a3");
  const seed = Math.round(clampNumber(options.seed, 0, 2 ** 31, 5)) >>> 0;
  const scale = clampNumber(options.scale, 0.05, 20, 1.5);
  const count = Math.floor(node.mesh.positions.length / 3);
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 1; i < world.positions.length; i += 3) {
    minY = Math.min(minY, world.positions[i]);
    maxY = Math.max(maxY, world.positions[i]);
  }
  const range = maxY - minY;
  const normals = rule === "slope" ? vertexNormals(world, count) : null;
  const colors: number[] = new Array(count * 3);
  for (let vertex = 0; vertex < count; vertex += 1) {
    let t = 0;
    if (rule === "height") {
      t = range > 1e-6 ? (world.positions[vertex * 3 + 1] - minY) / range : 0;
    } else if (rule === "slope") {
      t = 1 - Math.abs(normals![vertex][1]);
    } else if (rule === "noise") {
      t = valueNoise(
        world.positions[vertex * 3] * scale,
        world.positions[vertex * 3 + 1] * scale,
        world.positions[vertex * 3 + 2] * scale,
        seed,
      );
    } else {
      t = hash3(vertex, 0, seed, 19);
    }
    t = Math.min(1, Math.max(0, Number.isFinite(t) ? t : 0));
    colors[vertex * 3] = from[0] + (to[0] - from[0]) * t;
    colors[vertex * 3 + 1] = from[1] + (to[1] - from[1]) * t;
    colors[vertex * 3 + 2] = from[2] + (to[2] - from[2]) * t;
  }
  return { mesh: { ...node.mesh, colors } };
}
