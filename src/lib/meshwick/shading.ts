/**
 * Polygon shading for lowpoly meshes.
 *
 * Faceted geometry is the default. Smooth shading averages area-weighted face
 * normals across coincident positions; creased shading only averages faces
 * within an angle of the corner's own face, so curved areas stay smooth while
 * box-like edges remain hard. Per-corner vertices make both modes possible
 * without changing the mesh.
 */

import { facetMesh, type PolyMesh } from "./lowpoly";
import type { ShadingMode } from "./types";

export type ShadedMesh = ReturnType<typeof facetMesh>;

function roundKey(value: number): number {
  return Math.round(value / 1e-5);
}

export function shadeMesh(mesh: PolyMesh, shading: ShadingMode = "flat", creaseAngle = 40): ShadedMesh {
  const base = facetMesh(mesh);
  if (shading === "flat" || mesh.indices.length < 3) return base;

  const indices = mesh.indices;
  const positions = mesh.positions;
  const faceCount = Math.floor(indices.length / 3);
  if (!faceCount) return base;

  const faceNormals = new Float64Array(faceCount * 3);
  const unitNormals = new Float64Array(faceCount * 3);
  for (let face = 0; face < faceCount; face += 1) {
    const ia = indices[face * 3] * 3;
    const ib = indices[face * 3 + 1] * 3;
    const ic = indices[face * 3 + 2] * 3;
    const abx = positions[ib] - positions[ia];
    const aby = positions[ib + 1] - positions[ia + 1];
    const abz = positions[ib + 2] - positions[ia + 2];
    const acx = positions[ic] - positions[ia];
    const acy = positions[ic + 1] - positions[ia + 1];
    const acz = positions[ic + 2] - positions[ia + 2];
    const nx = aby * acz - abz * acy;
    const ny = abz * acx - abx * acz;
    const nz = abx * acy - aby * acx;
    const length = Math.hypot(nx, ny, nz) || 1;
    faceNormals[face * 3] = nx;
    faceNormals[face * 3 + 1] = ny;
    faceNormals[face * 3 + 2] = nz;
    unitNormals[face * 3] = nx / length;
    unitNormals[face * 3 + 1] = ny / length;
    unitNormals[face * 3 + 2] = nz / length;
  }

  // Corners that share a position shade together; the threshold is measured
  // against the corner's own face so one bad neighbour cannot cascade.
  const groups = new Map<string, number[]>();
  for (let corner = 0; corner < indices.length; corner += 1) {
    const vertex = indices[corner] * 3;
    const key = `${roundKey(positions[vertex])},${roundKey(positions[vertex + 1])},${roundKey(positions[vertex + 2])}`;
    const list = groups.get(key);
    if (list) list.push(corner);
    else groups.set(key, [corner]);
  }

  const cos = Math.cos((Math.min(180, Math.max(0, creaseAngle)) * Math.PI) / 180);
  const normals = new Float32Array(base.normals.length);
  for (const corners of groups.values()) {
    for (const corner of corners) {
      const own = Math.floor(corner / 3);
      const ownX = unitNormals[own * 3];
      const ownY = unitNormals[own * 3 + 1];
      const ownZ = unitNormals[own * 3 + 2];
      let sumX = 0;
      let sumY = 0;
      let sumZ = 0;
      for (const otherCorner of corners) {
        const other = Math.floor(otherCorner / 3);
        if (shading === "creased") {
          const dot =
            ownX * unitNormals[other * 3] +
            ownY * unitNormals[other * 3 + 1] +
            ownZ * unitNormals[other * 3 + 2];
          if (dot < cos) continue;
        }
        sumX += faceNormals[other * 3];
        sumY += faceNormals[other * 3 + 1];
        sumZ += faceNormals[other * 3 + 2];
      }
      const length = Math.hypot(sumX, sumY, sumZ);
      if (length > 1e-9) {
        normals[corner * 3] = sumX / length;
        normals[corner * 3 + 1] = sumY / length;
        normals[corner * 3 + 2] = sumZ / length;
      } else {
        normals[corner * 3] = ownX;
        normals[corner * 3 + 1] = ownY;
        normals[corner * 3 + 2] = ownZ;
      }
    }
  }

  return { ...base, normals };
}
