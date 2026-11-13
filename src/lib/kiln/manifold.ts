import { MAX_POLY_TRIANGLES, MAX_POLY_VERTICES, type PolyMesh } from "./lowpoly";
import type { BooleanOp, BooleanResult } from "./boolean";

/**
 * Exact CSG through the Manifold WASM kernel. The BSP path stays as the
 * synchronous default; this path is async because the kernel has to boot.
 *
 * Inputs are welded by position first, because Manifold requires an oriented
 * 2-manifold and Meshwick meshes often duplicate vertices at seams.
 */

type Solid = {
  numTri: () => number;
  isEmpty: () => boolean;
  getMesh: () => { numProp: number; vertProperties: Float32Array; triVerts: Uint32Array };
  delete: () => void;
};

type Kernel = {
  setup: () => void;
  Mesh: new (options: { numProp: number; vertProperties: Float32Array; triVerts: Uint32Array }) => object;
  Manifold: {
    ofMesh: (mesh: object) => Solid;
    union: (a: Solid, b: Solid) => Solid;
    difference: (a: Solid, b: Solid) => Solid;
    intersection: (a: Solid, b: Solid) => Solid;
  };
};

let loading: Promise<Kernel> | null = null;

export function loadManifold(): Promise<Kernel> {
  if (!loading) {
    loading = import("manifold-3d").then(async (mod) => {
      const factory = mod.default as unknown as () => Promise<Kernel>;
      const kernel = await factory();
      kernel.setup();
      return kernel;
    });
  }
  return loading;
}

function weld(mesh: PolyMesh): { positions: number[]; indices: number[] } | { error: string } {
  const positions: number[] = [];
  const indices: number[] = [];
  const byPosition = new Map<string, number>();
  const remap = new Map<number, number>();
  const count = Math.floor(mesh.positions.length / 3);
  const vertex = (old: number): number | null => {
    const cached = remap.get(old);
    if (cached !== undefined) return cached;
    if (old < 0 || old >= count) return null;
    const x = mesh.positions[old * 3];
    const y = mesh.positions[old * 3 + 1];
    const z = mesh.positions[old * 3 + 2];
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return null;
    const key = `${Math.round(x * 1e6)},${Math.round(y * 1e6)},${Math.round(z * 1e6)}`;
    const existing = byPosition.get(key);
    if (existing !== undefined) {
      remap.set(old, existing);
      return existing;
    }
    const index = positions.length / 3;
    positions.push(x, y, z);
    byPosition.set(key, index);
    remap.set(old, index);
    return index;
  };
  for (let i = 0; i + 2 < mesh.indices.length; i += 3) {
    const a = vertex(mesh.indices[i]);
    const b = vertex(mesh.indices[i + 1]);
    const c = vertex(mesh.indices[i + 2]);
    if (a === null || b === null || c === null) continue;
    if (a === b || b === c || c === a) continue;
    indices.push(a, b, c);
  }
  if (!indices.length) return { error: "meshwick_boolean needs two meshes with faces" };
  return { positions, indices };
}

function drop(solid: Solid | null | undefined) {
  try {
    solid?.delete();
  } catch {
    /* wasm object already released */
  }
}

export async function booleanMeshesManifold(a: PolyMesh, b: PolyMesh, op: BooleanOp): Promise<BooleanResult> {
  if (!a.indices.length || !b.indices.length) return { error: "meshwick_boolean needs two meshes with faces" };
  let kernel: Kernel;
  try {
    kernel = await loadManifold();
  } catch (error) {
    return { error: `exact kernel unavailable: ${error instanceof Error ? error.message : "load failed"}` };
  }
  const left = weld(a);
  const right = weld(b);
  if ("error" in left) return { error: left.error };
  if ("error" in right) return { error: right.error };
  let solidA: Solid | null = null;
  let solidB: Solid | null = null;
  let result: Solid | null = null;
  try {
    const meshA = new kernel.Mesh({
      numProp: 3,
      vertProperties: new Float32Array(left.positions),
      triVerts: new Uint32Array(left.indices),
    });
    const meshB = new kernel.Mesh({
      numProp: 3,
      vertProperties: new Float32Array(right.positions),
      triVerts: new Uint32Array(right.indices),
    });
    solidA = kernel.Manifold.ofMesh(meshA);
    solidB = kernel.Manifold.ofMesh(meshB);
    if (solidA.isEmpty() || solidB.isEmpty()) {
      return { error: "meshwick_boolean input is empty after welding" };
    }
    result =
      op === "union"
        ? kernel.Manifold.union(solidA, solidB)
        : op === "subtract"
          ? kernel.Manifold.difference(solidA, solidB)
          : kernel.Manifold.intersection(solidA, solidB);
    if (result.isEmpty() || result.numTri() === 0) {
      return { error: "meshwick_boolean produced no geometry; the meshes may not overlap" };
    }
    if (result.numTri() > MAX_POLY_TRIANGLES) {
      return { error: `meshwick_boolean produced ${result.numTri()} triangles, over the lowpoly budget; decimate the inputs first` };
    }
    const mesh = result.getMesh();
    const stride = Math.max(3, mesh.numProp || 3);
    const positions: number[] = [];
    for (let i = 0; i + 2 < mesh.vertProperties.length; i += stride) {
      positions.push(mesh.vertProperties[i], mesh.vertProperties[i + 1], mesh.vertProperties[i + 2]);
    }
    if (positions.length / 3 > MAX_POLY_VERTICES) {
      return { error: `meshwick_boolean produced ${positions.length / 3} vertices, over the lowpoly budget; decimate the inputs first` };
    }
    return { mesh: { positions, indices: Array.from(mesh.triVerts) } };
  } catch (error) {
    return {
      error: `exact boolean needs closed, consistently wound meshes: ${error instanceof Error ? error.message : "kernel rejected the input"}`,
    };
  } finally {
    drop(result);
    drop(solidA);
    drop(solidB);
  }
}
