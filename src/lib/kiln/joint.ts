import {
  MAX_POLY_TRIANGLES,
  MAX_POLY_VERTICES,
  type PolyMesh,
} from "./lowpoly";
import { rigBindHeads } from "./rigging";
import { findRigBone } from "./attach";
import {
  MAX_RIG_WEIGHT_OVERRIDES,
  type RigBone,
  type RigWeightOverride,
  type SceneNode,
  type SceneRig,
  type Vec3,
} from "./types";

/**
 * Joint caps: closed low-poly spheres centred on each bone head, appended to
 * the rigged mesh and pinned 100% to that bone through weight overrides. A
 * sphere is rotation-invariant, so each cap stays centred in the joint and
 * hides the gap that rigid skin weights open when a bone turns.
 */

export interface JointFillOptions {
  bone?: string;
  scale?: number;
  sides?: number;
  rings?: number;
}

export interface JointFillResult {
  mesh?: PolyMesh;
  weightOverrides?: RigWeightOverride[];
  caps?: number;
  error?: string;
}

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function sphere(center: Vec3, radius: number, sides: number, rings: number): { positions: Vec3[]; indices: number[] } {
  const positions: Vec3[] = [[center[0], center[1] + radius, center[2]]];
  for (let ring = 1; ring < rings; ring += 1) {
    const phi = (ring / rings) * Math.PI;
    const y = Math.cos(phi) * radius;
    const ringRadius = Math.sin(phi) * radius;
    for (let side = 0; side < sides; side += 1) {
      const theta = (side / sides) * Math.PI * 2;
      positions.push([
        center[0] + Math.cos(theta) * ringRadius,
        center[1] + y,
        center[2] + Math.sin(theta) * ringRadius,
      ]);
    }
  }
  const bottom = positions.length;
  positions.push([center[0], center[1] - radius, center[2]]);
  const indices: number[] = [];
  const first = 1;
  for (let side = 0; side < sides; side += 1) {
    const next = (side + 1) % sides;
    indices.push(0, first + next, first + side);
  }
  for (let ring = 0; ring + 2 < rings; ring += 1) {
    const lower = 1 + ring * sides;
    const upper = lower + sides;
    for (let side = 0; side < sides; side += 1) {
      const next = (side + 1) % sides;
      indices.push(lower + side, upper + side, upper + next);
      indices.push(lower + side, upper + next, lower + next);
    }
  }
  const last = 1 + (rings - 2) * sides;
  for (let side = 0; side < sides; side += 1) {
    const next = (side + 1) % sides;
    indices.push(bottom, last + side, last + next);
  }
  return { positions, indices };
}

function nearestColour(mesh: PolyMesh, colors: number[], point: Vec3): [number, number, number] {
  let best = -1;
  let bestDistance = Infinity;
  for (let i = 0; i < mesh.positions.length; i += 3) {
    const dx = mesh.positions[i] - point[0];
    const dy = mesh.positions[i + 1] - point[1];
    const dz = mesh.positions[i + 2] - point[2];
    const distance = dx * dx + dy * dy + dz * dz;
    if (distance < bestDistance) {
      bestDistance = distance;
      best = i / 3;
    }
  }
  if (best < 0) return [0.8, 0.8, 0.8];
  return [colors[best * 3] ?? 0.8, colors[best * 3 + 1] ?? 0.8, colors[best * 3 + 2] ?? 0.8];
}

export function fillJoints(node: SceneNode, rig: SceneRig, options: JointFillOptions = {}): JointFillResult {
  if (!node.mesh) return { error: "meshwick_joint_fill needs a rigged mesh" };
  const requested = typeof options.bone === "string" ? options.bone.trim() : "";
  let bones: RigBone[];
  if (requested) {
    const bone = findRigBone(rig, requested);
    if (!bone) return { error: `rig has no bone "${requested}" (available: ${rig.bones.map((item) => item.name).join(", ")})` };
    bones = [bone];
  } else {
    bones = rig.bones;
  }
  const heads = rigBindHeads(rig);
  const scale = clampNumber(options.scale, 0.2, 2, 1);
  const sides = Math.round(clampNumber(options.sides, 6, 16, 8));
  const rings = Math.round(clampNumber(options.rings, 3, 8, 4));
  const positions = [...node.mesh.positions];
  const indices = [...node.mesh.indices];
  const colors = node.mesh.colors ? [...node.mesh.colors] : null;
  const overrides: RigWeightOverride[] = [];
  let caps = 0;
  for (const bone of bones) {
    const head = heads.get(bone.id);
    if (!head) continue;
    const parent = bone.parentId ? rig.bones.find((item) => item.id === bone.parentId) : undefined;
    const length = bone.length || parent?.length || 0.2;
    const radius = clampNumber(scale * length * 0.4, 0.005, 2, 0.1);
    const cap = sphere(head, radius, sides, rings);
    const base = positions.length / 3;
    for (const point of cap.positions) positions.push(point[0], point[1], point[2]);
    for (const index of cap.indices) indices.push(base + index);
    if (colors) {
      const colour = nearestColour(node.mesh, colors, head);
      for (let i = 0; i < cap.positions.length; i += 1) colors.push(colour[0], colour[1], colour[2]);
    }
    for (let i = 0; i < cap.positions.length; i += 1) {
      overrides.push({ vertex: base + i, boneIds: [bone.id], weights: [1] });
    }
    caps += 1;
  }
  if (!caps) return { error: "meshwick_joint_fill found no bone heads to cap" };
  if (positions.length / 3 > MAX_POLY_VERTICES || indices.length / 3 > MAX_POLY_TRIANGLES) {
    return { error: "meshwick_joint_fill would exceed the lowpoly budget; cap selected bones instead" };
  }
  const existing = rig.weightOverrides ?? [];
  if (existing.length + overrides.length > MAX_RIG_WEIGHT_OVERRIDES) {
    return { error: "meshwick_joint_fill would exceed the rig weight override budget" };
  }
  return {
    mesh: { ...node.mesh, positions, indices, ...(colors ? { colors } : {}) },
    weightOverrides: [...existing, ...overrides],
    caps,
  };
}
