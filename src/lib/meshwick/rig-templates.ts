/**
 * Branched rig templates and rest-pose presets.
 *
 * A template fits its skeleton to the node's local bounds: humanoid proportions
 * for upright characters, quadruped proportions for four-legged creatures. The
 * existing automatic nearest-bone skinning and weight brush work unchanged
 * because these are ordinary RigBone trees with parent links.
 */

import { localBox } from "./bounds";
import type { RigBone, SceneNode, SceneRig, Vec3 } from "./types";

export const RIG_TEMPLATES = ["humanoid", "quadruped"] as const;
export type RigTemplate = (typeof RIG_TEMPLATES)[number];

export const POSE_PRESETS = ["idle", "walk", "run", "wave"] as const;
export type PosePreset = (typeof POSE_PRESETS)[number];

export function isRigTemplate(value: unknown): value is RigTemplate {
  return typeof value === "string" && (RIG_TEMPLATES as readonly string[]).includes(value);
}

export function isPosePreset(value: unknown): value is PosePreset {
  return typeof value === "string" && (POSE_PRESETS as readonly string[]).includes(value);
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function bone(
  id: string,
  name: string,
  offset: Vec3,
  length: number,
  parentId?: string,
): RigBone {
  return {
    id,
    name,
    ...(parentId ? { parentId } : {}),
    offset: offset.map(round) as Vec3,
    length: round(Math.max(0.02, length)),
    rotation: [0, 0, 0],
  };
}

function fitBox(node: SceneNode) {
  const box = localBox(node);
  const height = Math.max(0.2, box.max[1] - box.min[1]);
  const width = Math.max(0.1, box.max[0] - box.min[0]);
  const depth = Math.max(0.1, box.max[2] - box.min[2]);
  return {
    minY: box.min[1],
    height,
    width,
    depth,
    centerX: (box.min[0] + box.max[0]) / 2,
    centerZ: (box.min[2] + box.max[2]) / 2,
  };
}

function humanoidBones(node: SceneNode): RigBone[] {
  const fit = fitBox(node);
  const { minY, height: h, width: w, centerX, centerZ } = fit;
  const hipY = minY + h * 0.52;
  const legX = Math.max(w * 0.11, h * 0.018);
  const shoulder = Math.max(w * 0.34, h * 0.055);
  return [
    bone("hips", "Hips", [centerX, hipY, centerZ], h * 0.1),
    bone("spine", "Spine", [0, h * 0.08, 0], h * 0.3, "hips"),
    bone("head", "Head", [0, h * 0.26, 0], h * 0.12, "spine"),
    bone("armL", "Arm.L", [-shoulder, h * 0.26, 0], h * 0.23, "spine"),
    bone("forearmL", "Forearm.L", [0, -h * 0.23, 0], h * 0.22, "armL"),
    bone("armR", "Arm.R", [shoulder, h * 0.26, 0], h * 0.23, "spine"),
    bone("forearmR", "Forearm.R", [0, -h * 0.23, 0], h * 0.22, "armR"),
    bone("thighL", "Thigh.L", [-legX, -h * 0.01, 0], h * 0.22, "hips"),
    bone("shinL", "Shin.L", [0, -h * 0.22, 0], h * 0.22, "thighL"),
    bone("thighR", "Thigh.R", [legX, -h * 0.01, 0], h * 0.22, "hips"),
    bone("shinR", "Shin.R", [0, -h * 0.22, 0], h * 0.22, "thighR"),
  ];
}

function quadrupedBones(node: SceneNode): RigBone[] {
  const fit = fitBox(node);
  const { minY, height: h, width: w, depth: d, centerX, centerZ } = fit;
  const bodyY = minY + h * 0.58;
  const legX = Math.max(w * 0.32, h * 0.05);
  const frontZ = Math.max(d * 0.16, h * 0.04);
  const backZ = -Math.max(d * 0.16, h * 0.04);
  return [
    bone("body", "Body", [centerX, bodyY, centerZ - d * 0.05], h * 0.16),
    bone("chest", "Chest", [0, h * 0.02, d * 0.22], h * 0.16, "body"),
    bone("neck", "Neck", [0, h * 0.06, d * 0.14], h * 0.16, "chest"),
    bone("head", "Head", [0, h * 0.1, d * 0.12], h * 0.16, "neck"),
    bone("legFL", "Leg.FL", [-legX, -h * 0.12, frontZ], h * 0.26, "chest"),
    bone("shinFL", "Shin.FL", [0, -h * 0.26, 0], h * 0.24, "legFL"),
    bone("legFR", "Leg.FR", [legX, -h * 0.12, frontZ], h * 0.26, "chest"),
    bone("shinFR", "Shin.FR", [0, -h * 0.26, 0], h * 0.24, "legFR"),
    bone("legBL", "Leg.BL", [-legX, -h * 0.1, backZ], h * 0.27, "body"),
    bone("shinBL", "Shin.BL", [0, -h * 0.27, 0], h * 0.24, "legBL"),
    bone("legBR", "Leg.BR", [legX, -h * 0.1, backZ], h * 0.27, "body"),
    bone("shinBR", "Shin.BR", [0, -h * 0.27, 0], h * 0.24, "legBR"),
  ];
}

/** Build a branched humanoid or quadruped armature fitted to the node's bounds. */
export function createTemplateRig(node: SceneNode, template: RigTemplate, name?: string): SceneRig {
  const bones = template === "quadruped" ? quadrupedBones(node) : humanoidBones(node);
  return {
    id: `rig${Math.random().toString(36).slice(2, 8)}`,
    name: (name?.trim() || `${node.name} ${template} rig`).slice(0, 48),
    nodeId: node.id,
    bones,
    keys: [],
  };
}

const HUMAN_POSES: Record<PosePreset, Record<string, Vec3>> = {
  idle: {
    spine: [1.5, 0, 0],
    head: [-1, 0, 0],
    forearmL: [-6, 0, 0],
    forearmR: [-6, 0, 0],
  },
  walk: {
    spine: [4, 0, 0],
    head: [-2, 0, 0],
    armL: [26, 0, 2],
    armR: [-26, 0, -2],
    forearmL: [-18, 0, 0],
    forearmR: [-30, 0, 0],
    thighL: [-28, 0, 0],
    thighR: [28, 0, 0],
    shinL: [12, 0, 0],
    shinR: [30, 0, 0],
  },
  run: {
    spine: [12, 0, 0],
    head: [-8, 0, 0],
    armL: [55, 0, 4],
    armR: [-55, 0, -4],
    forearmL: [-55, 0, 0],
    forearmR: [-70, 0, 0],
    thighL: [-55, 0, 0],
    thighR: [55, 0, 0],
    shinL: [35, 0, 0],
    shinR: [70, 0, 0],
  },
  wave: {
    spine: [0, 0, 4],
    head: [0, 0, -8],
    armL: [5, 0, 0],
    armR: [0, 0, 155],
    forearmR: [0, 0, 25],
  },
};

const QUAD_POSES: Record<PosePreset, Record<string, Vec3>> = {
  idle: {
    neck: [1, 0, 0],
    head: [2, 0, 0],
  },
  walk: {
    neck: [-1, 0, 0],
    head: [-2, 0, 0],
    legFL: [26, 0, 0],
    legFR: [-26, 0, 0],
    legBL: [-26, 0, 0],
    legBR: [26, 0, 0],
    shinFL: [-12, 0, 0],
    shinFR: [18, 0, 0],
    shinBL: [18, 0, 0],
    shinBR: [-12, 0, 0],
  },
  run: {
    neck: [4, 0, 0],
    head: [-8, 0, 0],
    legFL: [48, 0, 0],
    legFR: [-48, 0, 0],
    legBL: [-48, 0, 0],
    legBR: [48, 0, 0],
    shinFL: [-30, 0, 0],
    shinFR: [34, 0, 0],
    shinBL: [34, 0, 0],
    shinBR: [-30, 0, 0],
  },
  wave: {
    head: [0, 0, 8],
    legFR: [0, 0, -40],
    shinFR: [0, 0, -50],
  },
};

/** Templates use stable ids, so presets also fit the procedural character rig. */
function presetTable(rig: SceneRig): Record<PosePreset, Record<string, Vec3>> {
  const quadruped = rig.bones.some((item) => item.id === "body" || item.id.startsWith("leg"));
  return quadruped ? QUAD_POSES : HUMAN_POSES;
}

/**
 * Apply a rest-pose preset and clear existing pose keys. Only bones present in
 * the preset change; returns how many bones were matched so callers can reject
 * a preset that does not fit the rig.
 */
export function applyPosePreset(rig: SceneRig, preset: PosePreset): { rig: SceneRig; matched: number } {
  const table = presetTable(rig)[preset];
  let matched = 0;
  const bones = rig.bones.map((item) => {
    const rotation = table[item.id];
    if (!rotation) return item;
    matched += 1;
    return { ...item, rotation: [...rotation] as Vec3 };
  });
  return { rig: { ...rig, bones, keys: [] }, matched };
}
