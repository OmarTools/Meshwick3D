import type { PolyMesh } from "./lowpoly";
import type { Vec3 } from "./types";

/**
 * Read-only mesh inspection: counts, bounds, volume, and the topology problems
 * that break boolean ops, skinning, and clean export.
 */

export interface MeshStats {
  vertices: number;
  triangles: number;
  edges: number;
  boundaryEdges: number;
  nonManifoldEdges: number;
  degenerateTriangles: number;
  duplicateVertices: number;
  unreferencedVertices: number;
  nonFiniteVertices: number;
  bounds: { min: Vec3; max: Vec3; size: Vec3; center: Vec3 } | null;
  volume: number | null;
  surfaceArea: number | null;
  /** Connected vertex components in the triangle mesh. */
  components: number;
  /** Euler-characteristic genus, only for closed meshes. */
  genus: number | null;
  watertight: boolean;
}

export interface MeshIssue {
  kind: string;
  count: number;
  detail: string;
}

export function meshStats(mesh: PolyMesh): MeshStats {
  const count = Math.floor(mesh.positions.length / 3);
  const triangles = Math.floor(mesh.indices.length / 3);
  const edges = new Map<number, number>();
  const edgeEnds = new Map<number, [number, number]>();
  const used = new Uint8Array(count);
  let validTriangles = 0;
  let degenerateTriangles = 0;
  let nonFiniteVertices = 0;
  let volume = 0;
  let area = 0;
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < count; i += 1) {
    const x = mesh.positions[i * 3];
    const y = mesh.positions[i * 3 + 1];
    const z = mesh.positions[i * 3 + 2];
    if (![x, y, z].every((value) => Number.isFinite(value))) {
      nonFiniteVertices += 1;
      continue;
    }
    min[0] = Math.min(min[0], x);
    min[1] = Math.min(min[1], y);
    min[2] = Math.min(min[2], z);
    max[0] = Math.max(max[0], x);
    max[1] = Math.max(max[1], y);
    max[2] = Math.max(max[2], z);
  }
  for (let t = 0; t + 2 < mesh.indices.length; t += 3) {
    const ia = mesh.indices[t];
    const ib = mesh.indices[t + 1];
    const ic = mesh.indices[t + 2];
    if (ia < 0 || ib < 0 || ic < 0 || ia >= count || ib >= count || ic >= count) continue;
    used[ia] = 1;
    used[ib] = 1;
    used[ic] = 1;
    validTriangles += 1;
    const ax = mesh.positions[ia * 3];
    const ay = mesh.positions[ia * 3 + 1];
    const az = mesh.positions[ia * 3 + 2];
    const bx = mesh.positions[ib * 3];
    const by = mesh.positions[ib * 3 + 1];
    const bz = mesh.positions[ib * 3 + 2];
    const cx = mesh.positions[ic * 3];
    const cy = mesh.positions[ic * 3 + 1];
    const cz = mesh.positions[ic * 3 + 2];
    const ux = bx - ax;
    const uy = by - ay;
    const uz = bz - az;
    const vx = cx - ax;
    const vy = cy - ay;
    const vz = cz - az;
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    const doubleArea = Math.hypot(nx, ny, nz);
    if (!(doubleArea > 1e-12)) degenerateTriangles += 1;
    area += doubleArea * 0.5;
    volume += (ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx)) / 6;
    const corners = [ia, ib, ic];
    for (let slot = 0; slot < 3; slot += 1) {
      const fromVertex = corners[slot];
      const toVertex = corners[(slot + 1) % 3];
      if (fromVertex === toVertex) continue;
      const low = Math.min(fromVertex, toVertex);
      const high = Math.max(fromVertex, toVertex);
      const key = low * Math.max(1, count) + high;
      edges.set(key, (edges.get(key) ?? 0) + 1);
      if (!edgeEnds.has(key)) edgeEnds.set(key, [low, high]);
    }
  }
  let boundaryEdges = 0;
  let nonManifoldEdges = 0;
  for (const uses of edges.values()) {
    if (uses === 1) boundaryEdges += 1;
    else if (uses > 2) nonManifoldEdges += 1;
  }
  let unreferencedVertices = 0;
  for (let i = 0; i < count; i += 1) if (!used[i]) unreferencedVertices += 1;
  const seen = new Map<string, number>();
  for (let i = 0; i < count; i += 1) {
    const x = mesh.positions[i * 3];
    const y = mesh.positions[i * 3 + 1];
    const z = mesh.positions[i * 3 + 2];
    if (![x, y, z].every((value) => Number.isFinite(value))) continue;
    const key = `${Math.round(x * 10000)},${Math.round(y * 10000)},${Math.round(z * 10000)}`;
    seen.set(key, (seen.get(key) ?? 0) + 1);
  }
  let duplicateVertices = 0;
  for (const occurrences of seen.values()) if (occurrences > 1) duplicateVertices += occurrences - 1;
  const watertight = boundaryEdges === 0 && nonManifoldEdges === 0 && nonFiniteVertices === 0 && triangles > 0;
  const parent = new Int32Array(count);
  for (let i = 0; i < count; i += 1) parent[i] = i;
  const find = (start: number): number => {
    let root = start;
    while (parent[root] !== root) root = parent[root];
    let cursor = start;
    while (parent[cursor] !== cursor) {
      const next = parent[cursor];
      parent[cursor] = root;
      cursor = next;
    }
    return root;
  };
  for (const [a, b] of edgeEnds.values()) {
    const rootA = find(a);
    const rootB = find(b);
    if (rootA !== rootB) parent[rootB] = rootA;
  }
  let usedCount = 0;
  let components = 0;
  for (let i = 0; i < count; i += 1) {
    if (!used[i]) continue;
    usedCount += 1;
    if (find(i) === i) components += 1;
  }
  const euler = usedCount - edges.size + validTriangles;
  const genus = watertight && validTriangles > 0 ? Math.max(0, Math.round((2 * components - euler) / 2)) : null;
  const hasBounds = Number.isFinite(min[0]) && Number.isFinite(max[0]);
  const bounds = hasBounds
    ? {
        min,
        max,
        size: [max[0] - min[0], max[1] - min[1], max[2] - min[2]] as Vec3,
        center: [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2] as Vec3,
      }
    : null;
  return {
    vertices: count,
    triangles,
    edges: edges.size,
    boundaryEdges,
    nonManifoldEdges,
    degenerateTriangles,
    duplicateVertices,
    unreferencedVertices,
    nonFiniteVertices,
    bounds,
    volume: triangles ? Math.abs(volume) : null,
    surfaceArea: triangles ? area : null,
    components,
    genus,
    watertight,
  };
}

export function validateMesh(mesh: PolyMesh): MeshIssue[] {
  const stats = meshStats(mesh);
  const issues: MeshIssue[] = [];
  if (stats.nonFiniteVertices) {
    issues.push({
      kind: "non-finite-vertices",
      count: stats.nonFiniteVertices,
      detail: `${stats.nonFiniteVertices} vertices have NaN or infinite coordinates`,
    });
  }
  if (stats.boundaryEdges) {
    issues.push({
      kind: "open-edges",
      count: stats.boundaryEdges,
      detail: `${stats.boundaryEdges} edges are used by one face, so the mesh is not closed`,
    });
  }
  if (stats.nonManifoldEdges) {
    issues.push({
      kind: "non-manifold-edges",
      count: stats.nonManifoldEdges,
      detail: `${stats.nonManifoldEdges} edges are shared by more than two faces`,
    });
  }
  if (stats.degenerateTriangles) {
    issues.push({
      kind: "degenerate-faces",
      count: stats.degenerateTriangles,
      detail: `${stats.degenerateTriangles} triangles have zero area`,
    });
  }
  if (stats.duplicateVertices) {
    issues.push({
      kind: "duplicate-vertices",
      count: stats.duplicateVertices,
      detail: `${stats.duplicateVertices} vertices duplicate another position`,
    });
  }
  if (stats.unreferencedVertices) {
    issues.push({
      kind: "unreferenced-vertices",
      count: stats.unreferencedVertices,
      detail: `${stats.unreferencedVertices} vertices are not used by any face`,
    });
  }
  return issues;
}
