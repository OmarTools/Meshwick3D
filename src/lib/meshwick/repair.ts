/**
 * Topology repair for poly meshes: weld coincident vertices, drop degenerate
 * and duplicate faces, prune non-manifold fins, make winding consistent and
 * outward, fill small boundary loops, and drop unreferenced vertices.
 *
 * Repair changes vertex order, so a rig on the node must be dropped (the tool
 * asks for `dropRig`). Vertex colours and sculpt masks follow their welded
 * representative; a filled hole's centre averages the loop.
 */

import { meshStats } from "./diagnostics";
import type { PolyMesh } from "./lowpoly";

type Face = [number, number, number];
type EdgeUse = { face: number; dir: number };
type ExtraVertex = { position: [number, number, number]; color?: [number, number, number]; mask?: number };

export type RepairOptions = {
  /** Position weld tolerance in meters, 1e-7 to 0.01. Default 1e-6. */
  weldTolerance?: number;
  /** Fill boundary loops. Default true. */
  fillHoles?: boolean;
  /** Largest loop to fill, in edges. Default 64. */
  maxHoleEdges?: number;
  /** Drop connected shells with fewer faces than this. 0 keeps all. */
  minShellFaces?: number;
};

export type RepairReport = {
  before: { vertices: number; triangles: number; boundaryEdges: number; nonManifoldEdges: number; degenerateTriangles: number };
  after: { vertices: number; triangles: number; boundaryEdges: number; nonManifoldEdges: number; degenerateTriangles: number };
  weldedVertices: number;
  degenerateFacesRemoved: number;
  duplicateFacesRemoved: number;
  nonManifoldFacesRemoved: number;
  facesFlipped: number;
  smallShellFacesRemoved: number;
  holesFilled: number;
  holesLeftOpen: number;
  watertight: boolean;
};

export type RepairOutcome = { mesh: PolyMesh; report: RepairReport } | { error: string };

function clamp(value: number, min: number, max: number, fallback: number): number {
  const n = typeof value === "number" && Number.isFinite(value) ? value : fallback;
  return Math.min(max, Math.max(min, n));
}

function edgeKey(a: number, b: number, count: number): number {
  return Math.min(a, b) * count + Math.max(a, b);
}

function faceArea(a: number, b: number, c: number, positions: number[]): number {
  const ax = positions[a * 3];
  const ay = positions[a * 3 + 1];
  const az = positions[a * 3 + 2];
  const ux = positions[b * 3] - ax;
  const uy = positions[b * 3 + 1] - ay;
  const uz = positions[b * 3 + 2] - az;
  const vx = positions[c * 3] - ax;
  const vy = positions[c * 3 + 1] - ay;
  const vz = positions[c * 3 + 2] - az;
  return 0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
}

function edgeUses(faces: readonly Face[], count: number): Map<number, EdgeUse[]> {
  const uses = new Map<number, EdgeUse[]>();
  faces.forEach((face, index) => {
    for (let slot = 0; slot < 3; slot += 1) {
      const from = face[slot];
      const to = face[(slot + 1) % 3];
      const key = edgeKey(from, to, count);
      const list = uses.get(key) ?? [];
      list.push({ face: index, dir: from < to ? 1 : -1 });
      uses.set(key, list);
    }
  });
  return uses;
}

export function repairMesh(mesh: PolyMesh, options: RepairOptions = {}): RepairOutcome {
  const vertexCount = Math.floor(mesh.positions.length / 3);
  if (vertexCount < 3 || mesh.indices.length < 3) return { error: "mesh has no triangles to repair" };
  const tolerance = clamp(options.weldTolerance ?? 1e-6, 1e-7, 0.01, 1e-6);
  const fillHoles = options.fillHoles !== false;
  const maxHoleEdges = Math.round(clamp(options.maxHoleEdges ?? 64, 3, 512, 64));
  const minShellFaces = Math.round(clamp(options.minShellFaces ?? 0, 0, 10000, 0));
  const before = meshStats(mesh);

  // 1. Weld by position. Representative vertex per position keeps its colour.
  const positions: number[] = [];
  const representative: number[] = [];
  const idOf = new Int32Array(vertexCount);
  const byKey = new Map<string, number>();
  for (let v = 0; v < vertexCount; v += 1) {
    const x = mesh.positions[v * 3];
    const y = mesh.positions[v * 3 + 1];
    const z = mesh.positions[v * 3 + 2];
    if (![x, y, z].every((value) => Number.isFinite(value))) continue;
    const key = `${Math.round(x / tolerance)},${Math.round(y / tolerance)},${Math.round(z / tolerance)}`;
    let id = byKey.get(key);
    if (id === undefined) {
      id = representative.length;
      byKey.set(key, id);
      representative.push(v);
      positions.push(x, y, z);
    }
    idOf[v] = id + 1;
  }
  if (representative.length < 3) return { error: "mesh has fewer than three distinct vertices" };
  const positionCount = representative.length;

  const colors = mesh.colors && mesh.colors.length >= vertexCount * 3 ? mesh.colors : undefined;
  const masks = mesh.mask && mesh.mask.length >= vertexCount ? mesh.mask : undefined;

  // 2. Drop invalid, degenerate, and duplicate faces.
  let faces: Face[] = [];
  const seen = new Set<string>();
  let degenerateRemoved = 0;
  let duplicateRemoved = 0;
  for (let t = 0; t + 2 < mesh.indices.length; t += 3) {
    const raw = [mesh.indices[t], mesh.indices[t + 1], mesh.indices[t + 2]];
    if (raw.some((index) => index < 0 || index >= vertexCount || idOf[index] === 0)) {
      degenerateRemoved += 1;
      continue;
    }
    const face: Face = [idOf[raw[0]] - 1, idOf[raw[1]] - 1, idOf[raw[2]] - 1];
    if (face[0] === face[1] || face[1] === face[2] || face[0] === face[2]) {
      degenerateRemoved += 1;
      continue;
    }
    if (faceArea(face[0], face[1], face[2], positions) <= 1e-12) {
      degenerateRemoved += 1;
      continue;
    }
    const key = [...face].sort((a, b) => a - b).join(",");
    if (seen.has(key)) {
      duplicateRemoved += 1;
      continue;
    }
    seen.add(key);
    faces.push(face);
  }
  if (!faces.length) return { error: "every triangle was degenerate or duplicated" };

  // 3. Prune faces on non-manifold edges, smallest area first, in rounds.
  let nonManifoldRemoved = 0;
  for (let round = 0; round < 20; round += 1) {
    const uses = edgeUses(faces, positionCount);
    const bad = [...uses.values()].filter((list) => list.length > 2);
    if (!bad.length) break;
    const victims = new Set<number>();
    for (const list of bad) {
      let best = -1;
      let bestArea = Infinity;
      for (const use of list) {
        const face = faces[use.face];
        const area = faceArea(face[0], face[1], face[2], positions);
        if (area < bestArea) {
          best = use.face;
          bestArea = area;
        }
      }
      if (best >= 0) victims.add(best);
    }
    if (!victims.size) break;
    faces = faces.filter((_, index) => !victims.has(index));
    nonManifoldRemoved += victims.size;
  }
  if (!faces.length) return { error: "every triangle sat on a non-manifold edge" };

  // 4. Consistent winding per connected shell.
  const uses = edgeUses(faces, positionCount);
  const sign = new Int8Array(faces.length);
  const component = new Int32Array(faces.length).fill(-1);
  let componentCount = 0;
  for (let root = 0; root < faces.length; root += 1) {
    if (sign[root] !== 0) continue;
    const label = componentCount;
    componentCount += 1;
    sign[root] = 1;
    component[root] = label;
    const queue = [root];
    while (queue.length) {
      const current = queue.pop() as number;
      const face = faces[current];
      for (let slot = 0; slot < 3; slot += 1) {
        const key = edgeKey(face[slot], face[(slot + 1) % 3], positionCount);
        for (const other of uses.get(key) ?? []) {
          if (other.face === current || sign[other.face] !== 0) continue;
          const relation = -uses.get(key)!.find((use) => use.face === current)!.dir * other.dir;
          sign[other.face] = (sign[current] * relation) as -1 | 1;
          component[other.face] = label;
          queue.push(other.face);
        }
      }
    }
  }

  let facesFlipped = 0;
  faces = faces.map((face, index) => {
    if (sign[index] > 0) return face;
    facesFlipped += 1;
    return [face[0], face[2], face[1]] as Face;
  });

  // 5. Point each closed shell outward.
  for (let label = 0; label < componentCount; label += 1) {
    let volume = 0;
    const closed = new Map<number, number>();
    let memberCount = 0;
    for (let index = 0; index < faces.length; index += 1) {
      if (component[index] !== label) continue;
      memberCount += 1;
      const face = faces[index];
      const [a, b, c] = face;
      const ax = positions[a * 3];
      const ay = positions[a * 3 + 1];
      const az = positions[a * 3 + 2];
      const bx = positions[b * 3];
      const by = positions[b * 3 + 1];
      const bz = positions[b * 3 + 2];
      const cx = positions[c * 3];
      const cy = positions[c * 3 + 1];
      const cz = positions[c * 3 + 2];
      volume += (ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx)) / 6;
      for (let slot = 0; slot < 3; slot += 1) {
        const key = edgeKey(face[slot], face[(slot + 1) % 3], positionCount);
        closed.set(key, (closed.get(key) ?? 0) + 1);
      }
    }
    if (memberCount < 4 || volume >= 0) continue;
    if (![...closed.values()].every((count) => count === 2)) continue;
    for (let index = 0; index < faces.length; index += 1) {
      if (component[index] !== label) continue;
      const face = faces[index];
      faces[index] = [face[0], face[2], face[1]];
      facesFlipped += 1;
    }
  }

  // 6. Optionally drop tiny floating shells before holes are filled.
  let smallShellRemoved = 0;
  if (minShellFaces > 0) {
    const sizes = new Int32Array(componentCount);
    for (const label of component) if (label >= 0) sizes[label] += 1;
    const keep = faces.filter((_, index) => sizes[component[index]] >= minShellFaces);
    smallShellRemoved = faces.length - keep.length;
    if (!keep.length) return { error: `every shell has fewer than ${minShellFaces} faces` };
    faces = keep;
  }

  // 7. Fill small boundary loops with a centroid fan.
  let holesFilled = 0;
  let holesLeft = 0;
  const extras: ExtraVertex[] = [];
  if (fillHoles) {
    const counts = new Map<number, number>();
    for (const face of faces) {
      for (let slot = 0; slot < 3; slot += 1) {
        const key = edgeKey(face[slot], face[(slot + 1) % 3], positionCount);
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
    }
    const outgoing = new Map<number, number[]>();
    for (const face of faces) {
      for (let slot = 0; slot < 3; slot += 1) {
        const from = face[slot];
        const to = face[(slot + 1) % 3];
        if ((counts.get(edgeKey(from, to, positionCount)) ?? 0) !== 1) continue;
        const list = outgoing.get(from) ?? [];
        list.push(to);
        outgoing.set(from, list);
      }
    }
    const loops: number[][] = [];
    for (const start of [...outgoing.keys()]) {
      while ((outgoing.get(start)?.length ?? 0) > 0) {
        const loop = [start];
        let current = start;
        for (;;) {
          const list = outgoing.get(current);
          if (!list?.length) break;
          const next = list.pop() as number;
          if (next === start) {
            if (loop.length >= 3) loops.push(loop);
            break;
          }
          if (loop.includes(next)) break;
          loop.push(next);
          current = next;
        }
      }
    }
    for (const loop of loops) {
      if (loop.length > maxHoleEdges) {
        holesLeft += 1;
        continue;
      }
      if (loop.length === 3) {
        faces.push([loop[0], loop[2], loop[1]]);
        holesFilled += 1;
        continue;
      }
      const center: ExtraVertex = { position: [0, 0, 0] };
      for (const id of loop) {
        center.position[0] += positions[id * 3] / loop.length;
        center.position[1] += positions[id * 3 + 1] / loop.length;
        center.position[2] += positions[id * 3 + 2] / loop.length;
      }
      if (colors) {
        center.color = [0, 0, 0];
        for (const id of loop) {
          const source = representative[id] * 3;
          center.color[0] += colors[source] / loop.length;
          center.color[1] += colors[source + 1] / loop.length;
          center.color[2] += colors[source + 2] / loop.length;
        }
      }
      if (masks) {
        center.mask = 0;
        for (const id of loop) center.mask += masks[representative[id]] / loop.length;
      }
      const centerId = positionCount + extras.length;
      extras.push(center);
      for (let slot = 0; slot < loop.length; slot += 1) {
        faces.push([loop[(slot + 1) % loop.length], loop[slot], centerId]);
      }
      holesFilled += 1;
    }
  }

  // 8. Rebuild compact arrays in stable position-id order.
  const used = new Set<number>();
  for (const face of faces) for (const id of face) used.add(id);
  const remap = new Map<number, number>();
  const outPositions: number[] = [];
  const outColors: number[] = [];
  const outMasks: number[] = [];
  for (const id of [...used].sort((a, b) => a - b)) {
    remap.set(id, outPositions.length / 3);
    if (id < positionCount) {
      const source = representative[id];
      outPositions.push(positions[id * 3], positions[id * 3 + 1], positions[id * 3 + 2]);
      if (colors) outColors.push(colors[source * 3], colors[source * 3 + 1], colors[source * 3 + 2]);
      if (masks) outMasks.push(masks[source]);
    } else {
      const extra = extras[id - positionCount];
      outPositions.push(...extra.position);
      if (colors) outColors.push(...(extra.color ?? [1, 1, 1]));
      if (masks) outMasks.push(extra.mask ?? 1);
    }
  }
  const indices: number[] = [];
  for (const face of faces) indices.push(remap.get(face[0])!, remap.get(face[1])!, remap.get(face[2])!);

  const repaired: PolyMesh = {
    positions: outPositions,
    indices,
    ...(colors ? { colors: outColors } : {}),
    ...(masks ? { mask: outMasks } : {}),
  };
  const after = meshStats(repaired);

  return {
    mesh: repaired,
    report: {
      before: {
        vertices: before.vertices,
        triangles: before.triangles,
        boundaryEdges: before.boundaryEdges,
        nonManifoldEdges: before.nonManifoldEdges,
        degenerateTriangles: before.degenerateTriangles,
      },
      after: {
        vertices: after.vertices,
        triangles: after.triangles,
        boundaryEdges: after.boundaryEdges,
        nonManifoldEdges: after.nonManifoldEdges,
        degenerateTriangles: after.degenerateTriangles,
      },
      weldedVertices: vertexCount - positionCount,
      degenerateFacesRemoved: degenerateRemoved,
      duplicateFacesRemoved: duplicateRemoved,
      nonManifoldFacesRemoved: nonManifoldRemoved,
      facesFlipped,
      smallShellFacesRemoved: smallShellRemoved,
      holesFilled,
      holesLeftOpen: holesLeft,
      watertight: after.watertight,
    },
  };
}
