import type { PolyMesh } from "./lowpoly";
import { meshStats, validateMesh, type MeshIssue } from "./diagnostics";
import type { Vec3 } from "./types";

/**
 * Engineering contract checks on a mesh: a triangle budget, watertightness,
 * ground contact, overall size tolerance, and a ray-sampled minimum wall
 * thickness. Everything is read-only and works without a CSG kernel.
 */

export type CheckContract = {
  maxTriangles?: number;
  watertight?: boolean;
  ground?: boolean;
  /** Expected world-space size in meters, X Y Z. */
  size?: Vec3;
  /** Allowed size and ground error in meters. */
  tolerance?: number;
  /** Minimum wall thickness in meters. */
  minWall?: number;
};

export type ContractCheck = {
  id: string;
  label: string;
  pass: boolean;
  detail: string;
};

export type CheckReport = {
  pass: boolean;
  checks: ContractCheck[];
  stats: {
    vertices: number;
    triangles: number;
    volume: number | null;
    surfaceArea: number | null;
    watertight: boolean;
    components: number;
    genus: number | null;
    minWall: number | null;
  };
  issues: MeshIssue[];
};

type Point = readonly [number, number, number];

function cross(a: Point, b: Point): Point {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function dot(a: Point, b: Point): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

/** Moller-Trumbore, returning the ray distance or null when it misses. */
function hit(origin: Point, direction: Point, a: Point, b: Point, c: Point): number | null {
  const edge1: Point = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const edge2: Point = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const p = cross(direction, edge2);
  const determinant = dot(edge1, p);
  if (Math.abs(determinant) < 1e-10) return null;
  const inverse = 1 / determinant;
  const s: Point = [origin[0] - a[0], origin[1] - a[1], origin[2] - a[2]];
  const u = inverse * dot(s, p);
  if (u < 0 || u > 1) return null;
  const q = cross(s, edge1);
  const v = inverse * dot(direction, q);
  if (v < 0 || u + v > 1) return null;
  const distance = inverse * dot(edge2, q);
  return distance > 1e-9 ? distance : null;
}

/**
 * Casts a 4x4 grid of axis-aligned rays through the mesh on each axis and
 * measures the shortest gap between entry and exit surfaces. This is an
 * approximation: angled or off-grid thin walls can be missed.
 */
export function measureMinWall(mesh: PolyMesh, samplesPerAxis = 4): number | null {
  const stats = meshStats(mesh);
  if (!stats.bounds) return null;
  const { min, max } = stats.bounds;
  const count = Math.floor(mesh.positions.length / 3);
  let best: number | null = null;
  for (let axis = 0; axis < 3; axis += 1) {
    const span = max[axis] - min[axis];
    if (!(span > 1e-6)) continue;
    const u = (axis + 1) % 3;
    const v = (axis + 2) % 3;
    const spanU = max[u] - min[u];
    const spanV = max[v] - min[v];
    for (let i = 0; i < samplesPerAxis; i += 1) {
      for (let j = 0; j < samplesPerAxis; j += 1) {
        const tu = 0.12 + (0.76 * (i + 0.5)) / samplesPerAxis;
        const tv = 0.12 + (0.76 * (j + 0.5)) / samplesPerAxis;
        const origin: [number, number, number] = [0, 0, 0];
        const direction: Point = [0, 0, 0];
        origin[u] = min[u] + spanU * tu;
        origin[v] = min[v] + spanV * tv;
        origin[axis] = min[axis] - span * 0.08 - 1;
        (direction as [number, number, number])[axis] = 1;
        const distances: number[] = [];
        for (let t = 0; t + 2 < mesh.indices.length; t += 3) {
          const ia = mesh.indices[t];
          const ib = mesh.indices[t + 1];
          const ic = mesh.indices[t + 2];
          if (ia < 0 || ib < 0 || ic < 0 || ia >= count || ib >= count || ic >= count) continue;
          const a: Point = [mesh.positions[ia * 3], mesh.positions[ia * 3 + 1], mesh.positions[ia * 3 + 2]];
          const b: Point = [mesh.positions[ib * 3], mesh.positions[ib * 3 + 1], mesh.positions[ib * 3 + 2]];
          const c: Point = [mesh.positions[ic * 3], mesh.positions[ic * 3 + 1], mesh.positions[ic * 3 + 2]];
          const distance = hit(origin, direction, a, b, c);
          if (distance !== null) distances.push(distance);
        }
        if (distances.length < 2) continue;
        distances.sort((a, b) => a - b);
        const unique: number[] = [];
        for (const distance of distances) {
          if (!unique.length || distance - unique[unique.length - 1] > 1e-5) unique.push(distance);
        }
        for (let k = 0; k + 1 < unique.length; k += 2) {
          const gap = unique[k + 1] - unique[k];
          if (gap > 1e-5 && (best === null || gap < best)) best = gap;
        }
      }
    }
  }
  return best;
}

export function checkMesh(mesh: PolyMesh, contract: CheckContract = {}): CheckReport {
  const stats = meshStats(mesh);
  const issues = validateMesh(mesh);
  const checks: ContractCheck[] = [];
  const tolerance = typeof contract.tolerance === "number" && Number.isFinite(contract.tolerance)
    ? Math.max(0, contract.tolerance)
    : 0.01;

  // Duplicate and unreferenced vertices are cleanup hints, not broken solids,
  // so they do not fail the contract on their own.
  const blocking = new Set(["open-edges", "non-manifold-edges", "degenerate-faces", "non-finite-vertices"]);
  const blockingIssues = issues.filter((issue) => blocking.has(issue.kind));
  checks.push({
    id: "topology",
    label: "Topology",
    pass: blockingIssues.length === 0,
    detail: blockingIssues.length
      ? blockingIssues.map((issue) => issue.detail).join("; ")
      : "no open, non-manifold, or degenerate faces",
  });
  if (contract.watertight === true) {
    checks.push({
      id: "watertight",
      label: "Watertight",
      pass: stats.watertight,
      detail: stats.watertight ? "closed manifold surface" : `${stats.boundaryEdges} open edges, ${stats.nonManifoldEdges} non-manifold edges`,
    });
  }
  if (typeof contract.maxTriangles === "number" && Number.isFinite(contract.maxTriangles)) {
    const limit = Math.max(0, Math.round(contract.maxTriangles));
    checks.push({
      id: "triangles",
      label: "Triangles",
      pass: stats.triangles <= limit,
      detail: `${stats.triangles} / ${limit}`,
    });
  }
  if (contract.ground === true) {
    const floor = stats.bounds ? stats.bounds.min[1] : NaN;
    checks.push({
      id: "ground",
      label: "On the ground",
      pass: Number.isFinite(floor) && Math.abs(floor) <= Math.max(tolerance, 0.001),
      detail: Number.isFinite(floor) ? `min Y ${floor.toFixed(4)} m` : "no vertices",
    });
  }
  if (contract.size) {
    const measured = stats.bounds?.size ?? [0, 0, 0];
    const missed = contract.size.some((value, axis) => Math.abs(measured[axis] - value) > tolerance);
    checks.push({
      id: "size",
      label: "Overall size",
      pass: !missed,
      detail: `measured ${measured.map((value) => value.toFixed(3)).join(" x ")} m`,
    });
  }
  const minWall = measureMinWall(mesh);
  if (typeof contract.minWall === "number" && Number.isFinite(contract.minWall)) {
    checks.push({
      id: "wall",
      label: "Min wall",
      pass: minWall !== null && minWall + 1e-6 >= contract.minWall,
      detail: minWall === null ? "could not measure" : `${(minWall * 1000).toFixed(2)} mm, need ${(contract.minWall * 1000).toFixed(2)} mm`,
    });
  }
  return {
    pass: checks.every((check) => check.pass),
    checks,
    stats: {
      vertices: stats.vertices,
      triangles: stats.triangles,
      volume: stats.volume,
      surfaceArea: stats.surfaceArea,
      watertight: stats.watertight,
      components: stats.components,
      genus: stats.genus,
      minWall,
    },
    issues,
  };
}
