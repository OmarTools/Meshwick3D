import { MAX_POLY_TRIANGLES, type PolyMesh } from "./lowpoly";
import { worldMesh } from "./boolean";
import type { SceneNode, Vec3 } from "./types";

/**
 * Collision proxies derived from a mesh: a world-space AABB box, an
 * incremental convex hull, or a capsule around the longest axis. Proxies are
 * cheap stand-ins for physics and occlusion, not render meshes.
 */

export const COLLISION_SHAPES = ["box", "hull", "capsule"] as const;
export type CollisionShape = (typeof COLLISION_SHAPES)[number];

export function isCollisionShape(value: unknown): value is CollisionShape {
  return value === "box" || value === "hull" || value === "capsule";
}

export interface CollisionOptions {
  detail?: number;
  sides?: number;
  rings?: number;
}

export interface CollisionResult {
  mesh?: PolyMesh;
  error?: string;
}

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

interface Box3 {
  min: Vec3;
  max: Vec3;
  center: Vec3;
  size: Vec3;
}

function meshBounds(mesh: PolyMesh): Box3 | null {
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < mesh.positions.length; i += 3) {
    for (let axis = 0; axis < 3; axis += 1) {
      const value = mesh.positions[i + axis];
      if (!Number.isFinite(value)) continue;
      min[axis] = Math.min(min[axis], value);
      max[axis] = Math.max(max[axis], value);
    }
  }
  if (!Number.isFinite(min[0]) || !Number.isFinite(max[0])) return null;
  return {
    min,
    max,
    center: [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2],
    size: [max[0] - min[0], max[1] - min[1], max[2] - min[2]],
  };
}

function weld(positions: Vec3[], indices: number[]): PolyMesh {
  const values: number[] = [];
  const lookup = new Map<string, number>();
  const remapped = indices.map((vertex) => {
    const point = positions[vertex];
    const key = `${Math.round(point[0] * 10000)},${Math.round(point[1] * 10000)},${Math.round(point[2] * 10000)}`;
    const existing = lookup.get(key);
    if (existing !== undefined) return existing;
    const index = values.length / 3;
    values.push(point[0], point[1], point[2]);
    lookup.set(key, index);
    return index;
  });
  return { positions: values, indices: remapped };
}

function boxMesh(bounds: Box3): PolyMesh {
  const [x0, y0, z0] = bounds.min;
  const [x1, y1, z1] = bounds.max;
  const positions: Vec3[] = [
    [x0, y0, z0],
    [x1, y0, z0],
    [x1, y1, z0],
    [x0, y1, z0],
    [x0, y0, z1],
    [x1, y0, z1],
    [x1, y1, z1],
    [x0, y1, z1],
  ];
  const indices = [
    0, 3, 2, 0, 2, 1,
    4, 5, 6, 4, 6, 7,
    0, 1, 5, 0, 5, 4,
    3, 7, 6, 3, 6, 2,
    0, 4, 7, 0, 7, 3,
    1, 2, 6, 1, 6, 5,
  ];
  return { positions: positions.flat(), indices };
}

interface HullFace {
  a: number;
  b: number;
  c: number;
  normal: Vec3;
  w: number;
}

function faceOf(points: Vec3[], a: number, b: number, c: number, interior: Vec3): HullFace | null {
  const pa = points[a];
  const pb = points[b];
  const pc = points[c];
  const ux = pb[0] - pa[0];
  const uy = pb[1] - pa[1];
  const uz = pb[2] - pa[2];
  const vx = pc[0] - pa[0];
  const vy = pc[1] - pa[1];
  const vz = pc[2] - pa[2];
  const nx = uy * vz - uz * vy;
  const ny = uz * vx - ux * vz;
  const nz = ux * vy - uy * vx;
  const length = Math.hypot(nx, ny, nz);
  if (length < 1e-12) return null;
  let normal: Vec3 = [nx / length, ny / length, nz / length];
  let w = normal[0] * pa[0] + normal[1] * pa[1] + normal[2] * pa[2];
  if (normal[0] * interior[0] + normal[1] * interior[1] + normal[2] * interior[2] - w > 0) {
    normal = [-normal[0], -normal[1], -normal[2]];
    w = -w;
    return { a, b: c, c: b, normal, w };
  }
  return { a, b, c, normal, w };
}

function hullMesh(points: Vec3[], detail: number): CollisionResult {
  const unique = new Map<string, Vec3>();
  for (const point of points) {
    if (!point.every((value) => Number.isFinite(value))) continue;
    const key = `${Math.round(point[0] * 1e4)},${Math.round(point[1] * 1e4)},${Math.round(point[2] * 1e4)}`;
    if (!unique.has(key)) unique.set(key, point);
  }
  let cloud = [...unique.values()];
  if (cloud.length < 4) return { error: "meshwick_collision hull needs at least four distinct points" };
  if (cloud.length > detail) {
    const stride = Math.ceil(cloud.length / detail);
    const sampled = cloud.filter((_, index) => index % stride === 0);
    const extremes: Vec3[] = [];
    for (let axis = 0; axis < 3; axis += 1) {
      let low = cloud[0];
      let high = cloud[0];
      for (const point of cloud) {
        if (point[axis] < low[axis]) low = point;
        if (point[axis] > high[axis]) high = point;
      }
      extremes.push(low, high);
    }
    const merged = new Map<string, Vec3>();
    for (const point of [...sampled, ...extremes]) {
      merged.set(`${Math.round(point[0] * 1e4)},${Math.round(point[1] * 1e4)},${Math.round(point[2] * 1e4)}`, point);
    }
    cloud = [...merged.values()];
  }
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (const point of cloud) {
    minX = Math.min(minX, point[0]);
    minY = Math.min(minY, point[1]);
    minZ = Math.min(minZ, point[2]);
    maxX = Math.max(maxX, point[0]);
    maxY = Math.max(maxY, point[1]);
    maxZ = Math.max(maxZ, point[2]);
  }
  const scale = Math.max(maxX - minX, maxY - minY, maxZ - minZ, 1);
  const eps = scale * 1e-7;

  const farthestFrom = (origin: Vec3) => {
    let best = 0;
    let bestDistance = -1;
    for (let i = 0; i < cloud.length; i += 1) {
      const point = cloud[i];
      const distance = (point[0] - origin[0]) ** 2 + (point[1] - origin[1]) ** 2 + (point[2] - origin[2]) ** 2;
      if (distance > bestDistance) {
        bestDistance = distance;
        best = i;
      }
    }
    return { index: best, distance: Math.sqrt(bestDistance) };
  };
  let low = 0;
  for (let i = 1; i < cloud.length; i += 1) if (cloud[i][0] < cloud[low][0]) low = i;
  const second = farthestFrom(cloud[low]);
  if (second.distance < eps) return { error: "meshwick_collision hull needs a non-degenerate point cloud" };
  const lineStart = cloud[low];
  const lineEnd = cloud[second.index];
  const lineDirection: Vec3 = [
    lineEnd[0] - lineStart[0],
    lineEnd[1] - lineStart[1],
    lineEnd[2] - lineStart[2],
  ];
  let third = -1;
  let bestLine = 0;
  for (let i = 0; i < cloud.length; i += 1) {
    if (i === low || i === second.index) continue;
    const point = cloud[i];
    const dx = point[0] - lineStart[0];
    const dy = point[1] - lineStart[1];
    const dz = point[2] - lineStart[2];
    const cx = lineDirection[1] * dz - lineDirection[2] * dy;
    const cy = lineDirection[2] * dx - lineDirection[0] * dz;
    const cz = lineDirection[0] * dy - lineDirection[1] * dx;
    const distance = Math.hypot(cx, cy, cz) / Math.hypot(...lineDirection);
    if (distance > bestLine) {
      bestLine = distance;
      third = i;
    }
  }
  if (third < 0 || bestLine < eps) return { error: "meshwick_collision hull needs a non-flat mesh" };
  const planeNormal = (() => {
    const a = cloud[low];
    const b = cloud[second.index];
    const c = cloud[third];
    const ux = b[0] - a[0];
    const uy = b[1] - a[1];
    const uz = b[2] - a[2];
    const vx = c[0] - a[0];
    const vy = c[1] - a[1];
    const vz = c[2] - a[2];
    return [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx] as Vec3;
  })();
  const normalLength = Math.hypot(...planeNormal) || 1;
  let fourth = -1;
  let bestPlane = 0;
  for (let i = 0; i < cloud.length; i += 1) {
    if (i === low || i === second.index || i === third) continue;
    const point = cloud[i];
    const distance = Math.abs(
      (planeNormal[0] * (point[0] - lineStart[0]) +
        planeNormal[1] * (point[1] - lineStart[1]) +
        planeNormal[2] * (point[2] - lineStart[2])) /
        normalLength,
    );
    if (distance > bestPlane) {
      bestPlane = distance;
      fourth = i;
    }
  }
  if (fourth < 0 || bestPlane < eps) return { error: "meshwick_collision hull needs a non-flat mesh" };
  const tetra = [low, second.index, third, fourth];
  const interior: Vec3 = [
    (cloud[tetra[0]][0] + cloud[tetra[1]][0] + cloud[tetra[2]][0] + cloud[tetra[3]][0]) / 4,
    (cloud[tetra[0]][1] + cloud[tetra[1]][1] + cloud[tetra[2]][1] + cloud[tetra[3]][1]) / 4,
    (cloud[tetra[0]][2] + cloud[tetra[1]][2] + cloud[tetra[2]][2] + cloud[tetra[3]][2]) / 4,
  ];
  let faces: HullFace[] = [];
  for (const [a, b, c] of [
    [tetra[0], tetra[1], tetra[2]],
    [tetra[0], tetra[3], tetra[1]],
    [tetra[0], tetra[2], tetra[3]],
    [tetra[1], tetra[3], tetra[2]],
  ]) {
    const face = faceOf(cloud, a, b, c, interior);
    if (face) faces.push(face);
  }
  if (faces.length < 4) return { error: "meshwick_collision hull could not seed a tetrahedron" };
  const isTetra = new Set(tetra);
  for (let index = 0; index < cloud.length; index += 1) {
    if (isTetra.has(index)) continue;
    const point = cloud[index];
    const visible = faces.filter(
      (face) => face.normal[0] * point[0] + face.normal[1] * point[1] + face.normal[2] * point[2] - face.w > eps,
    );
    if (!visible.length) continue;
    const horizon = new Map<string, [number, number]>();
    for (const face of visible) {
      for (const [u, v] of [
        [face.a, face.b],
        [face.b, face.c],
        [face.c, face.a],
      ]) {
        const reverse = `${v},${u}`;
        if (horizon.has(reverse)) horizon.delete(reverse);
        else horizon.set(`${u},${v}`, [u, v]);
      }
    }
    const visibleSet = new Set(visible);
    faces = faces.filter((face) => !visibleSet.has(face));
    for (const [u, v] of horizon.values()) {
      const face = faceOf(cloud, u, v, index, interior);
      if (face) faces.push(face);
    }
    if (faces.length > MAX_POLY_TRIANGLES) return { error: "meshwick_collision hull is too dense" };
  }
  const positions: Vec3[] = [];
  const indices: number[] = [];
  for (const face of faces) {
    indices.push(positions.length, positions.length + 1, positions.length + 2);
    positions.push(cloud[face.a], cloud[face.b], cloud[face.c]);
  }
  return { mesh: weld(positions, indices) };
}

function capsuleMesh(bounds: Box3, sides: number, rings: number): CollisionResult {
  const size = bounds.size;
  const axis = size[0] >= size[1] && size[0] >= size[2] ? 0 : size[2] >= size[1] ? 2 : 1;
  const others = [0, 1, 2].filter((index) => index !== axis);
  const radius = Math.min(size[others[0]], size[others[1]]) / 2;
  if (radius < 1e-4) return { error: "meshwick_collision capsule needs a non-flat mesh" };
  const half = Math.max(0, size[axis] / 2 - radius);
  const local: Vec3[] = [[0, -half - radius, 0]];
  const profile: Array<{ y: number; r: number }> = [];
  for (let i = 1; i <= rings; i += 1) {
    const phi = (i / rings) * (Math.PI / 2);
    profile.push({ y: -half - radius * Math.cos(phi), r: radius * Math.sin(phi) });
  }
  if (half > 1e-6) profile.push({ y: half, r: radius });
  for (let i = rings - 1; i >= 1; i -= 1) {
    const phi = (i / rings) * (Math.PI / 2);
    profile.push({ y: half + radius * Math.cos(phi), r: radius * Math.sin(phi) });
  }
  const ringStarts: number[] = [];
  for (const ring of profile) {
    ringStarts.push(local.length);
    for (let side = 0; side < sides; side += 1) {
      const angle = (side / sides) * Math.PI * 2;
      local.push([Math.cos(angle) * ring.r, ring.y, Math.sin(angle) * ring.r]);
    }
  }
  const topPole = local.length;
  local.push([0, half + radius, 0]);
  const indices: number[] = [];
  const first = ringStarts[0];
  for (let side = 0; side < sides; side += 1) {
    const next = (side + 1) % sides;
    indices.push(0, first + side, first + next);
  }
  for (let ring = 0; ring + 1 < ringStarts.length; ring += 1) {
    const lower = ringStarts[ring];
    const upper = ringStarts[ring + 1];
    for (let side = 0; side < sides; side += 1) {
      const next = (side + 1) % sides;
      indices.push(lower + side, upper + side, upper + next);
      indices.push(lower + side, upper + next, lower + next);
    }
  }
  const last = ringStarts[ringStarts.length - 1];
  for (let side = 0; side < sides; side += 1) {
    const next = (side + 1) % sides;
    indices.push(topPole, last + next, last + side);
  }
  const rotated = local.map(([x, y, z]): Vec3 => {
    const world: Vec3 =
      axis === 0 ? [bounds.center[0] + y, bounds.center[1] + x, bounds.center[2] + z]
        : axis === 2 ? [bounds.center[0] + x, bounds.center[1] + z, bounds.center[2] + y]
          : [bounds.center[0] + x, bounds.center[1] + y, bounds.center[2] + z];
    return world;
  });
  return { mesh: weld(rotated, indices) };
}

export function collisionMesh(node: SceneNode, shape: CollisionShape, options: CollisionOptions = {}): CollisionResult {
  const world = worldMesh(node);
  if (!world || !world.indices.length) return { error: "meshwick_collision needs a mesh with faces" };
  const bounds = meshBounds(world);
  if (!bounds) return { error: "meshwick_collision needs a mesh with finite bounds" };
  if (shape === "box") return { mesh: boxMesh(bounds) };
  if (shape === "capsule") {
    return capsuleMesh(
      bounds,
      Math.round(clampNumber(options.sides, 6, 24, 10)),
      Math.round(clampNumber(options.rings, 2, 8, 3)),
    );
  }
  const detail = Math.round(clampNumber(options.detail, 64, 4000, 1200));
  const points: Vec3[] = [];
  for (let i = 0; i < world.positions.length; i += 3) {
    points.push([world.positions[i], world.positions[i + 1], world.positions[i + 2]]);
  }
  return hullMesh(points, detail);
}
