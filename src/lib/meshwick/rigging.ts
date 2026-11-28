import { localBox } from "./bounds";
import {
  MAX_RIG_BONES,
  MAX_RIG_KEYS,
  MAX_RIG_WEIGHT_INFLUENCES,
  clamp,
  type RigBone,
  type RigWeightOverride,
  type SceneNode,
  type SceneRig,
  type Vec3,
} from "./types";

const DEGREE_LIMIT = 720;

const BONE_NAMES = [
  "Root",
  "Hips",
  "Spine",
  "Chest",
  "Neck",
  "Head",
  "Upper Arm",
  "Forearm",
  "Hand",
  "Thigh",
  "Shin",
  "Tip",
];

/**
 * Multi-part kits and flat planes have no single stable skin. Imported models
 * do: their hierarchy is merged into one geometry and skinned like a built-in
 * mesh.
 */
export function canRigNode(node: SceneNode): boolean {
  if (node.kind === "kit") return false;
  if (node.kind === "primitive" && node.shape === "plane") return false;
  return true;
}

export function createDefaultRig(node: SceneNode, boneCount = 3, name?: string): SceneRig {
  const count = Math.round(clamp(boneCount, 2, MAX_RIG_BONES, 3));
  const box = localBox(node);
  const height = Math.max(0.2, box.max[1] - box.min[1]);
  const segment = height / count;
  const centerX = (box.min[0] + box.max[0]) / 2;
  const centerZ = (box.min[2] + box.max[2]) / 2;
  const names = count === 2
    ? ["Root", "Tip"]
    : count === 3
      ? ["Root", "Spine", "Tip"]
      : BONE_NAMES.slice(0, count);
  const bones: RigBone[] = names.map((boneName, index) => ({
    id: `b${index}`,
    name: boneName,
    ...(index > 0 ? { parentId: `b${index - 1}` } : {}),
    offset: index === 0 ? [centerX, box.min[1], centerZ] : [0, segment, 0],
    length: segment,
    rotation: [0, 0, 0],
  }));
  return {
    id: `rig${Math.random().toString(36).slice(2, 8)}`,
    name: (name?.trim() || `${node.name} rig`).slice(0, 48),
    nodeId: node.id,
    bones,
    keys: [],
  };
}

/** Rest rotations for every bone, before pose keys are applied. */
export function baseRigPose(rig: SceneRig): Record<string, Vec3> {
  const pose: Record<string, Vec3> = {};
  for (const bone of rig.bones) pose[bone.id] = [...bone.rotation];
  return pose;
}

function keyPose(rig: SceneRig, key: { pose: Record<string, Vec3> }, boneId: string): Vec3 {
  return key.pose[boneId] ?? rig.bones.find((bone) => bone.id === boneId)?.rotation ?? [0, 0, 0];
}

function blend(a: Vec3, b: Vec3, t: number): Vec3 {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

/** Sample local bone rotations in degrees at a scene time. */
export function sampleRigPose(rig: SceneRig, time: number): Record<string, Vec3> {
  const pose = baseRigPose(rig);
  const keys = rig.keys;
  if (!keys.length) return pose;
  if (time <= keys[0].t) {
    for (const bone of rig.bones) pose[bone.id] = [...keyPose(rig, keys[0], bone.id)];
    return pose;
  }
  const last = keys[keys.length - 1];
  if (time >= last.t) {
    for (const bone of rig.bones) pose[bone.id] = [...keyPose(rig, last, bone.id)];
    return pose;
  }
  const right = keys.findIndex((key) => key.t >= time);
  const a = keys[right - 1];
  const b = keys[right];
  const span = b.t - a.t;
  const t = span <= 0 ? 0 : (time - a.t) / span;
  for (const bone of rig.bones) pose[bone.id] = blend(keyPose(rig, a, bone.id), keyPose(rig, b, bone.id), t);
  return pose;
}

/**
 * Upsert a posed bone at a time. Pose edits auto-key at the playhead, so moving
 * the timeline and rotating another bone builds a bone animation.
 */
export function updateRigPose(rig: SceneRig, time: number, boneId: string, rotation: Vec3): SceneRig {
  if (!rig.bones.some((bone) => bone.id === boneId)) return rig;
  const t = Math.round(Math.max(0, time) * 1000) / 1000;
  const pose = sampleRigPose(rig, t);
  pose[boneId] = rotation.map((value) => Math.round(clamp(value, -DEGREE_LIMIT, DEGREE_LIMIT, 0) * 10) / 10) as Vec3;
  const key = { t, pose };
  const keys = rig.keys.filter((item) => Math.abs(item.t - t) > 0.0001);
  keys.push(key);
  keys.sort((a, b) => a.t - b.t);
  return { ...rig, keys: keys.slice(-MAX_RIG_KEYS) };
}

export function deleteRigPoseKey(rig: SceneRig, time: number): SceneRig {
  return { ...rig, keys: rig.keys.filter((key) => Math.abs(key.t - time) > 0.0001) };
}

export function clearRigPose(rig: SceneRig): SceneRig {
  return { ...rig, keys: [] };
}

export function resetRigPose(rig: SceneRig): SceneRig {
  return {
    ...rig,
    bones: rig.bones.map((bone) => ({ ...bone, rotation: [0, 0, 0] })),
    keys: [],
  };
}

/**
 * A stable glTF node name for a bone. Both the viewport and exporter use this
 * name so animation tracks resolve against the cloned skeleton.
 */
export function rigBoneObjectName(rig: Pick<SceneRig, "id">, bone: RigBone): string {
  const clean = (value: string) => value.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 32) || "bone";
  return `meshwick_${clean(rig.id)}_${clean(bone.id)}`;
}

/** Joint heads in node-local bind space. */
export function rigBindHeads(rig: Pick<SceneRig, "bones">): Map<string, Vec3> {
  const heads = new Map<string, Vec3>();
  for (const bone of rig.bones) {
    const parent = bone.parentId ? heads.get(bone.parentId) : undefined;
    heads.set(bone.id, parent
      ? [parent[0] + bone.offset[0], parent[1] + bone.offset[1], parent[2] + bone.offset[2]]
      : [...bone.offset]);
  }
  return heads;
}

/** Sum the selected bone's influence for one skinned vertex. */
export function boneWeightAt(
  skinIndex: ArrayLike<number>,
  skinWeight: ArrayLike<number>,
  vertex: number,
  boneIndex: number,
): number {
  const offset = vertex * 4;
  let weight = 0;
  for (let slot = 0; slot < 4; slot += 1) {
    if (skinIndex[offset + slot] === boneIndex) weight += skinWeight[offset + slot] ?? 0;
  }
  return Math.max(0, Math.min(1, weight));
}

const WEIGHT_STOPS: Array<[number, [number, number, number]]> = [
  [0, [0.12, 0.36, 0.95]],
  [0.35, [0.08, 0.8, 0.84]],
  [0.65, [0.96, 0.82, 0.18]],
  [1, [0.95, 0.25, 0.12]],
];

/** Blue-to-red debug color for one bone's influence. */
export function weightHeatColor(weight: number): [number, number, number] {
  const t = Math.max(0, Math.min(1, Number.isFinite(weight) ? weight : 0));
  for (let index = 1; index < WEIGHT_STOPS.length; index += 1) {
    const [to, toColor] = WEIGHT_STOPS[index];
    const [from, fromColor] = WEIGHT_STOPS[index - 1];
    if (t > to) continue;
    const mix = to === from ? 0 : (t - from) / (to - from);
    return [
      fromColor[0] + (toColor[0] - fromColor[0]) * mix,
      fromColor[1] + (toColor[1] - fromColor[1]) * mix,
      fromColor[2] + (toColor[2] - fromColor[2]) * mix,
    ];
  }
  return [0.95, 0.25, 0.12];
}

/** Apply sparse painted weights over the automatic skin attributes in place. */
export function applyRigWeightOverrides(
  skinIndex: Uint16Array,
  skinWeight: Float32Array,
  overrides: readonly RigWeightOverride[] | undefined,
  bones: readonly RigBone[],
): void {
  if (!overrides?.length) return;
  const boneIndexById = new Map(bones.map((bone, index) => [bone.id, index]));
  for (const override of overrides) {
    const offset = Math.round(override.vertex) * 4;
    if (!Number.isInteger(override.vertex) || override.vertex < 0 || offset + 3 >= skinIndex.length || offset + 3 >= skinWeight.length) continue;
    const entries: Array<[number, number]> = [];
    const seen = new Set<number>();
    for (let slot = 0; slot < MAX_RIG_WEIGHT_INFLUENCES; slot += 1) {
      const index = boneIndexById.get(override.boneIds[slot] ?? "");
      const weight = Number(override.weights[slot]);
      if (index === undefined || seen.has(index) || !Number.isFinite(weight) || weight <= 0.0001) continue;
      seen.add(index);
      entries.push([index, weight]);
    }
    entries.sort((a, b) => b[1] - a[1]);
    const kept = entries.slice(0, MAX_RIG_WEIGHT_INFLUENCES);
    const total = kept.reduce((sum, [, weight]) => sum + weight, 0);
    if (total <= 0) continue;
    for (let slot = 0; slot < MAX_RIG_WEIGHT_INFLUENCES; slot += 1) {
      skinIndex[offset + slot] = 0;
      skinWeight[offset + slot] = 0;
    }
    for (const [slot, [index, weight]] of kept.entries()) {
      skinIndex[offset + slot] = index;
      skinWeight[offset + slot] = weight / total;
    }
  }
}

/** Read one vertex back into the persistent bone-id form used by scene data. */
export function readRigVertexWeight(
  skinIndex: ArrayLike<number>,
  skinWeight: ArrayLike<number>,
  vertex: number,
  bones: readonly RigBone[],
): RigWeightOverride | null {
  const offset = Math.round(vertex) * 4;
  if (!Number.isInteger(vertex) || vertex < 0 || offset + 3 >= skinIndex.length || offset + 3 >= skinWeight.length) return null;
  const entries: Array<[string, number]> = [];
  const seen = new Set<string>();
  for (let slot = 0; slot < MAX_RIG_WEIGHT_INFLUENCES; slot += 1) {
    const bone = bones[skinIndex[offset + slot]];
    const weight = Number(skinWeight[offset + slot]);
    if (!bone || seen.has(bone.id) || !Number.isFinite(weight) || weight <= 0.0001) continue;
    seen.add(bone.id);
    entries.push([bone.id, weight]);
  }
  entries.sort((a, b) => b[1] - a[1]);
  const kept = entries.slice(0, MAX_RIG_WEIGHT_INFLUENCES);
  const total = kept.reduce((sum, [, weight]) => sum + weight, 0);
  if (total <= 0) return null;
  return {
    vertex,
    boneIds: kept.map(([boneId]) => boneId),
    weights: kept.map(([, weight]) => Math.round((weight / total) * 10000) / 10000),
  };
}

/** Add or remove one bone's influence for a vertex, keeping four influences normalized. */
export function paintRigVertexWeight(
  skinIndex: Uint16Array,
  skinWeight: Float32Array,
  vertex: number,
  boneIndex: number,
  delta: number,
): boolean {
  const offset = Math.round(vertex) * 4;
  if (
    !Number.isInteger(vertex) ||
    vertex < 0 ||
    !Number.isInteger(boneIndex) ||
    boneIndex < 0 ||
    offset + 3 >= skinIndex.length ||
    offset + 3 >= skinWeight.length ||
    !Number.isFinite(delta) ||
    delta === 0
  ) return false;

  const entries = new Map<number, number>();
  for (let slot = 0; slot < MAX_RIG_WEIGHT_INFLUENCES; slot += 1) {
    const index = skinIndex[offset + slot];
    const weight = skinWeight[offset + slot];
    if (weight > 0.0001) entries.set(index, (entries.get(index) ?? 0) + weight);
  }
  const selected = entries.get(boneIndex) ?? 0;
  const next = new Map(entries);
  const target = clamp(selected + delta, 0, 1, selected);
  next.delete(boneIndex);

  // Adding a new bone needs a free influence slot; replace the weakest one.
  if (target > 0 && !entries.has(boneIndex) && next.size >= MAX_RIG_WEIGHT_INFLUENCES) {
    const weakest = [...next.entries()].sort((a, b) => a[1] - b[1])[0];
    if (weakest) next.delete(weakest[0]);
  }

  const others = [...next.entries()];
  const otherTotal = others.reduce((sum, [, weight]) => sum + weight, 0);
  if (target <= 0) {
    if (otherTotal <= 0) {
      next.clear();
      next.set(boneIndex, 1);
    } else {
      for (const [index, weight] of others) next.set(index, weight / otherTotal);
    }
  } else if (otherTotal <= 0) {
    next.clear();
    next.set(boneIndex, 1);
  } else {
    const scale = (1 - target) / otherTotal;
    for (const [index, weight] of others) next.set(index, weight * scale);
    next.set(boneIndex, target);
  }

  const sorted = [...next.entries()]
    .filter(([, weight]) => weight > 0.0001)
    .sort((a, b) => b[1] - a[1])
    .slice(0, MAX_RIG_WEIGHT_INFLUENCES);
  const total = sorted.reduce((sum, [, weight]) => sum + weight, 0);
  if (total <= 0) return false;
  const nextIndex = [0, 0, 0, 0];
  const nextWeight = [0, 0, 0, 0];
  sorted.forEach(([index, weight], slot) => {
    nextIndex[slot] = index;
    nextWeight[slot] = weight / total;
  });

  let changed = false;
  for (let slot = 0; slot < MAX_RIG_WEIGHT_INFLUENCES; slot += 1) {
    if (skinIndex[offset + slot] !== nextIndex[slot] || Math.abs(skinWeight[offset + slot] - nextWeight[slot]) > 0.000001) {
      changed = true;
      skinIndex[offset + slot] = nextIndex[slot];
      skinWeight[offset + slot] = nextWeight[slot];
    }
  }
  return changed;
}
