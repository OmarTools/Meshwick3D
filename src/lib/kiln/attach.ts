import { sampleRigPose } from "./rigging";
import type { RigBone, SceneNode, SceneRig, Vec3 } from "./types";

/**
 * Socket a prop into a rig bone.
 *
 * The skeleton pose comes from the same sampler the viewport uses, so the
 * placement matches what is on screen at that time. The result is baked into
 * the prop's own transform (Meshwick nodes have no parent links), which keeps
 * export, undo, and autosave working without touching the renderer.
 */

type Quat = [number, number, number, number];

const DEG = Math.PI / 180;

function quatFromEulerDegrees(euler: Vec3): Quat {
  const x = euler[0] * DEG * 0.5;
  const y = euler[1] * DEG * 0.5;
  const z = euler[2] * DEG * 0.5;
  const c1 = Math.cos(x);
  const c2 = Math.cos(y);
  const c3 = Math.cos(z);
  const s1 = Math.sin(x);
  const s2 = Math.sin(y);
  const s3 = Math.sin(z);
  return [
    s1 * c2 * c3 + c1 * s2 * s3,
    c1 * s2 * c3 - s1 * c2 * s3,
    c1 * c2 * s3 + s1 * s2 * c3,
    c1 * c2 * c3 - s1 * s2 * s3,
  ];
}

function quatMultiply(a: Quat, b: Quat): Quat {
  return [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ];
}

function rotateVector(q: Quat, v: Vec3): Vec3 {
  const [x, y, z, w] = q;
  const tx = 2 * (y * v[2] - z * v[1]);
  const ty = 2 * (z * v[0] - x * v[2]);
  const tz = 2 * (x * v[1] - y * v[0]);
  return [
    v[0] + w * tx + (y * tz - z * ty),
    v[1] + w * ty + (z * tx - x * tz),
    v[2] + w * tz + (x * ty - y * tx),
  ];
}

/** Euler XYZ degrees, matching the order THREE.Bone and the node use. */
function eulerDegreesFromQuat(q: Quat): Vec3 {
  const [x, y, z, w] = q;
  const m11 = 1 - 2 * (y * y + z * z);
  const m12 = 2 * (x * y - z * w);
  const m13 = 2 * (x * z + y * w);
  const m22 = 1 - 2 * (x * x + z * z);
  const m23 = 2 * (y * z - x * w);
  const m32 = 2 * (y * z + x * w);
  const m33 = 1 - 2 * (x * x + y * y);
  const clean = (value: number) => Math.round(value / DEG * 1000) / 1000;
  const ey = Math.asin(Math.min(1, Math.max(-1, m13)));
  if (Math.abs(m13) < 0.9999999) {
    return [clean(Math.atan2(-m23, m33)), clean(ey), clean(Math.atan2(-m12, m11))];
  }
  return [clean(Math.atan2(m32, m22)), clean(ey), 0];
}

function normalise(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

export function findRigBone(rig: SceneRig, name: string): RigBone | undefined {
  const wanted = normalise(name);
  if (!wanted) return undefined;
  return (
    rig.bones.find((bone) => normalise(bone.id) === wanted) ??
    rig.bones.find((bone) => normalise(bone.name) === wanted)
  );
}

function readVec(value: unknown): Vec3 | undefined {
  if (!Array.isArray(value) || value.length !== 3) return undefined;
  if (!value.every((item) => typeof item === "number" && Number.isFinite(item))) return undefined;
  return [value[0], value[1], value[2]];
}

/** Bone head and world rotation in the rigged node's local space. */
export function boneWorldTransform(
  rig: SceneRig,
  bone: RigBone,
  time: number,
): { position: Vec3; rotation: Quat } | null {
  const pose = sampleRigPose(rig, Math.max(0, time));
  const byId = new Map(rig.bones.map((item) => [item.id, item]));
  const chain: RigBone[] = [];
  const seen = new Set<string>();
  let current: RigBone | undefined = bone;
  while (current) {
    if (seen.has(current.id)) return null;
    seen.add(current.id);
    chain.push(current);
    current = current.parentId ? byId.get(current.parentId) : undefined;
  }
  chain.reverse();
  let position: Vec3 = [0, 0, 0];
  let rotation: Quat = [0, 0, 0, 1];
  for (const item of chain) {
    const offset = rotateVector(rotation, item.offset);
    position = [position[0] + offset[0], position[1] + offset[1], position[2] + offset[2]];
    const local = pose[item.id] ?? item.rotation;
    rotation = quatMultiply(rotation, quatFromEulerDegrees(local));
  }
  return { position, rotation };
}

export interface AttachOptions {
  bone?: string;
  time?: number;
  offset?: unknown;
  rotation?: unknown;
}

export interface AttachResult {
  node?: SceneNode;
  bone?: RigBone;
  error?: string;
}

export function attachToBone(
  node: SceneNode,
  rig: SceneRig,
  rigNode: SceneNode,
  options: AttachOptions = {},
): AttachResult {
  const name = typeof options.bone === "string" ? options.bone.trim() : "";
  if (!name) return { error: "meshwick_attach needs a bone name" };
  const bone = findRigBone(rig, name);
  if (!bone) {
    const names = rig.bones.map((item) => item.name).join(", ");
    return { error: `rig has no bone "${name}" (available: ${names})` };
  }
  const time = typeof options.time === "number" && Number.isFinite(options.time) ? options.time : 0;
  const world = boneWorldTransform(rig, bone, time);
  if (!world) return { error: "rig bone hierarchy has a cycle" };
  const offset = readVec(options.offset) ?? [0, 0, 0];
  const extra = readVec(options.rotation) ?? [0, 0, 0];
  // Bone space is the rigged mesh's local space, so the rig's own transform
  // frames the socket. The prop's previous transform is irrelevant here.
  const local = rotateVector(world.rotation, offset);
  const scaled: Vec3 = [
    (world.position[0] + local[0]) * rigNode.scale[0],
    (world.position[1] + local[1]) * rigNode.scale[1],
    (world.position[2] + local[2]) * rigNode.scale[2],
  ];
  const nodeRotation = quatFromEulerDegrees(rigNode.rotation);
  const placed = rotateVector(nodeRotation, scaled);
  const round = (value: number) => Math.round(value * 10000) / 10000;
  const position: Vec3 = [
    round(rigNode.position[0] + placed[0]),
    round(rigNode.position[1] + placed[1]),
    round(rigNode.position[2] + placed[2]),
  ];
  const rotation = eulerDegreesFromQuat(
    quatMultiply(quatMultiply(nodeRotation, world.rotation), quatFromEulerDegrees(extra)),
  );
  return { node: { ...node, position, rotation }, bone };
}
