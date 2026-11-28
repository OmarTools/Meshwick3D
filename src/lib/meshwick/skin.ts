import * as THREE from "three";
import { applyRigWeightOverrides, rigBindHeads } from "./rigging";
import type { RigBone, RigWeightOverride } from "./types";

function distanceToBone(x: number, y: number, z: number, head: readonly number[], length: number): number {
  const t = length <= 0 ? 0 : Math.max(0, Math.min(1, (y - head[1]) / length));
  const dx = x - head[0];
  const dy = y - (head[1] + length * t);
  const dz = z - head[2];
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

/**
 * Bind every vertex to its two closest bones, then apply painted overrides.
 * The geometry is edited in place, so pass a clone when the source is reused.
 */
export function attachSkin(
  geometry: THREE.BufferGeometry,
  bones: RigBone[],
  weightOverrides?: readonly RigWeightOverride[],
): THREE.BufferGeometry {
  const positions = geometry.getAttribute("position");
  if (!positions) return geometry;
  const heads = rigBindHeads({ bones });
  const segments = bones.map((bone) => ({
    head: heads.get(bone.id) ?? bone.offset,
    length: bone.length,
  }));
  const skinIndex = new Uint16Array(positions.count * 4);
  const skinWeight = new Float32Array(positions.count * 4);
  for (let vertex = 0; vertex < positions.count; vertex += 1) {
    const x = positions.getX(vertex);
    const y = positions.getY(vertex);
    const z = positions.getZ(vertex);
    const nearest = segments
      .map((segment, index) => ({
        index,
        distance: distanceToBone(x, y, z, segment.head, segment.length),
      }))
      .sort((a, b) => a.distance - b.distance)
      .slice(0, 2);
    const scores = nearest.map((item) => 1 / Math.pow(item.distance + 0.035, 2));
    const total = scores.reduce((sum, value) => sum + value, 0) || 1;
    nearest.forEach((item, slot) => {
      skinIndex[vertex * 4 + slot] = item.index;
      skinWeight[vertex * 4 + slot] = scores[slot] / total;
    });
  }
  applyRigWeightOverrides(skinIndex, skinWeight, weightOverrides, bones);
  geometry.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(skinIndex, 4));
  geometry.setAttribute("skinWeight", new THREE.Float32BufferAttribute(skinWeight, 4));
  return geometry;
}
