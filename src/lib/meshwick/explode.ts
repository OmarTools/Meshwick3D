/**
 * Explode a mesh into loose pieces for diagrams, and merge loose meshes back.
 *
 * Islands mode splits at disconnected vertex graphs, so a welded model comes
 * apart only where it has real seams. Faces mode detaches every triangle, which
 * is what an exploded technical drawing of a single shell wants.
 */

import type { PolyMesh } from "./lowpoly";

export const EXPLODE_MODES = ["islands", "faces"] as const;
export type ExplodeMode = (typeof EXPLODE_MODES)[number];

export function isExplodeMode(value: string): value is ExplodeMode {
  return (EXPLODE_MODES as readonly string[]).includes(value);
}

export type Vec3 = [number, number, number];

export type ExplodeOptions = {
  mode?: ExplodeMode;
  /** Metres each piece moves away from the mesh centre. Zero keeps the layout intact. */
  distance?: number;
  seed?: number;
  /** Piece budget, 1 to 48. */
  max?: number;
};

export type ExplodePiece = { mesh: PolyMesh; offset: Vec3; centroid: Vec3 };

export type ExplodeResult = { pieces: ExplodePiece[] } | { error: string };

function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function buildPiece(mesh: PolyMesh, triangles: number[]): PolyMesh {
  const remap = new Map<number, number>();
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const hasColors = Boolean(mesh.colors && mesh.colors.length >= mesh.positions.length);
  for (const t of triangles) {
    for (let e = 0; e < 3; e += 1) {
      const source = mesh.indices[t + e];
      let index = remap.get(source);
      if (index === undefined) {
        index = positions.length / 3;
        remap.set(source, index);
        positions.push(mesh.positions[source * 3], mesh.positions[source * 3 + 1], mesh.positions[source * 3 + 2]);
        if (hasColors && mesh.colors) {
          colors.push(mesh.colors[source * 3], mesh.colors[source * 3 + 1], mesh.colors[source * 3 + 2]);
        }
      }
      indices.push(index);
    }
  }
  return { positions, indices, ...(hasColors ? { colors } : {}) };
}

function centroidOf(mesh: PolyMesh): Vec3 {
  const verts = mesh.positions.length / 3 || 1;
  let x = 0;
  let y = 0;
  let z = 0;
  for (let i = 0; i < mesh.positions.length; i += 3) {
    x += mesh.positions[i];
    y += mesh.positions[i + 1];
    z += mesh.positions[i + 2];
  }
  return [x / verts, y / verts, z / verts];
}

function meshCentre(mesh: PolyMesh): Vec3 {
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < mesh.positions.length; i += 3) {
    minX = Math.min(minX, mesh.positions[i]);
    maxX = Math.max(maxX, mesh.positions[i]);
    minY = Math.min(minY, mesh.positions[i + 1]);
    maxY = Math.max(maxY, mesh.positions[i + 1]);
    minZ = Math.min(minZ, mesh.positions[i + 2]);
    maxZ = Math.max(maxZ, mesh.positions[i + 2]);
  }
  return [(minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2];
}

export function explodeMesh(mesh: PolyMesh, options: ExplodeOptions = {}): ExplodeResult {
  const triangles = mesh.indices.length / 3;
  if (triangles < 2) return { error: "that mesh has nothing to explode" };
  const mode: ExplodeMode = options.mode === "faces" ? "faces" : "islands";
  const distance = Math.min(2, Math.max(0, typeof options.distance === "number" ? options.distance : 0.25));
  const max = Math.min(48, Math.max(1, Math.round(typeof options.max === "number" ? options.max : 48)));
  const random = seeded((typeof options.seed === "number" ? options.seed : 5) >>> 0);
  const centre = meshCentre(mesh);

  let groups: number[][];
  if (mode === "faces") {
    if (triangles > max) {
      return { error: `faces mode makes one piece per triangle; this mesh has ${triangles} and the budget is ${max}` };
    }
    groups = Array.from({ length: triangles }, (_, t) => [t * 3]);
  } else {
    const verts = mesh.positions.length / 3;
    const parent = new Int32Array(verts).fill(-1);
    const find = (value: number): number => {
      let root = value;
      while (parent[root] >= 0) root = parent[root];
      while (parent[value] >= 0) {
        const next = parent[value];
        parent[value] = root;
        value = next;
      }
      return root;
    };
    const union = (a: number, b: number) => {
      const ra = find(a);
      const rb = find(b);
      if (ra !== rb) parent[rb] = ra;
    };
    for (let t = 0; t + 2 < mesh.indices.length; t += 3) {
      union(mesh.indices[t], mesh.indices[t + 1]);
      union(mesh.indices[t + 1], mesh.indices[t + 2]);
    }
    const buckets = new Map<number, number[]>();
    for (let t = 0; t + 2 < mesh.indices.length; t += 3) {
      const root = find(mesh.indices[t]);
      const bucket = buckets.get(root);
      if (bucket) bucket.push(t);
      else buckets.set(root, [t]);
    }
    groups = [...buckets.values()];
    if (groups.length > max) {
      return { error: `this mesh has ${groups.length} islands and the budget is ${max}` };
    }
  }

  const pieces: ExplodePiece[] = [];
  for (const tris of groups) {
    const piece = buildPiece(mesh, tris);
    const centroid = centroidOf(piece);
    const dx = centroid[0] - centre[0];
    const dy = centroid[1] - centre[1];
    const dz = centroid[2] - centre[2];
    const length = Math.hypot(dx, dy, dz);
    const dirx = length > 1e-6 ? dx / length : 0;
    const diry = length > 1e-6 ? dy / length : 1;
    const dirz = length > 1e-6 ? dz / length : 0;
    const spread = distance * (0.7 + 0.6 * random());
    const clean = (value: number) => (value === 0 ? 0 : value);
    const offset: Vec3 = [clean(dirx * spread), clean(diry * spread), clean(dirz * spread)];
    pieces.push({ mesh: piece, offset, centroid });
  }
  return { pieces };
}

/** three's XYZ Euler rotation, matching how the viewport places a node. */
function rotateEuler(v: Vec3, degrees: Vec3): Vec3 {
  const [rx, ry, rz] = degrees.map((d) => (d * Math.PI) / 180);
  const a = Math.cos(rx);
  const b = Math.sin(rx);
  const c = Math.cos(ry);
  const d = Math.sin(ry);
  const e = Math.cos(rz);
  const f = Math.sin(rz);
  const m00 = c * e;
  const m01 = -c * f;
  const m02 = d;
  const m10 = a * f + b * e * d;
  const m11 = a * e - b * f * d;
  const m12 = -b * c;
  const m20 = b * f - a * e * d;
  const m21 = b * e + a * f * d;
  const m22 = a * c;
  return [
    m00 * v[0] + m01 * v[1] + m02 * v[2],
    m10 * v[0] + m11 * v[1] + m12 * v[2],
    m20 * v[0] + m21 * v[1] + m22 * v[2],
  ];
}

export type MergeInput = {
  mesh: PolyMesh;
  position: Vec3;
  rotation: Vec3;
  scale: Vec3;
  /** Fallback colour for meshes without vertex colours. */
  color: Vec3;
};

/** Bake each mesh's node transform into its vertices and weld them into one mesh. */
export function mergeMeshes(inputs: MergeInput[]): PolyMesh {
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  for (const input of inputs) {
    const { mesh, position, rotation, scale, color } = input;
    const offset = positions.length / 3;
    const ownColors = Boolean(mesh.colors && mesh.colors.length >= mesh.positions.length);
    for (let i = 0; i < mesh.positions.length; i += 3) {
      const local: Vec3 = [mesh.positions[i] * scale[0], mesh.positions[i + 1] * scale[1], mesh.positions[i + 2] * scale[2]];
      const turned = rotateEuler(local, rotation);
      positions.push(turned[0] + position[0], turned[1] + position[1], turned[2] + position[2]);
      if (ownColors && mesh.colors) colors.push(mesh.colors[i], mesh.colors[i + 1], mesh.colors[i + 2]);
      else colors.push(color[0], color[1], color[2]);
    }
    for (const index of mesh.indices) indices.push(index + offset);
  }
  // Always carry colours: meshes without vertex colours fall back to their
  // material colour, so a merged result stays stylistically consistent.
  return { positions, indices, colors };
}
