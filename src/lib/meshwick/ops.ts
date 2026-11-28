import { addKeyframe, pruneAnimation } from "./animation";
import { boundsSize, nodeWorldBox } from "./bounds";
import { aimCamera } from "./camera";
import { buildCharacter, isCharacter } from "./character";
import { cutMesh, isShatterStyle, shatterMesh } from "./fracture";
import { decimateMesh } from "./decimate";
import { imageToMesh, isImageMode } from "./image-mesh";
import { getImagePreset } from "./image-presets";
import { displaceMesh, maskMesh, paletteMesh } from "./image-ops";
import { buildImageMaterial } from "./image-material";
import { repairMesh } from "./repair";
import { explodeMesh, isExplodeMode, mergeMeshes } from "./explode";
import { gearMesh, isGearStyle, ropeMesh } from "./generators";
import { baseProfile } from "./profiles";
import { assemblyReport, assemblySummary, BOX_FACES, boxFace, boxSupport, isLodAlternate, orientedBox, type BoxFace } from "./assembly";
import { buildTextureLab, LAB_PATTERNS, type LabPattern } from "./texture-lab";
import { buildTextureRecipe } from "./texture-recipe";
import { drapeMesh } from "./cloth";
import { erodeMesh, isErodeMode } from "./erode";
import { attachToBone } from "./attach";
import { booleanMeshes, isBooleanOp, worldMesh } from "./boolean";
import { booleanMeshesManifold } from "./manifold";
import { meshStats, validateMesh } from "./diagnostics";
import { checkMesh } from "./check";
import { collisionMesh, isCollisionShape } from "./collision";
import { isPaintRule, paintMesh } from "./paint";
import { analyzeSilhouette } from "./silhouette";
import { fillJoints } from "./joint";
import { bakeImpostor } from "./impostor";
import { findRigForNode } from "./types";
import { isSculptOp, sculptMesh } from "./sculpt";
import { buildRecipe } from "./recipes";
import { KIT_MATERIAL } from "./kits";
import { LOWPOLY_LOOK, MAX_POLY_TRIANGLES, MAX_POLY_VERTICES, isLowpoly, lowpolyMesh, parseCustomMesh, type PolyMesh } from "./lowpoly";
import { withPivot } from "./pivot";
import { canRigNode, createDefaultRig, updateRigPose } from "./rigging";
import { applyPosePreset, createTemplateRig, isPosePreset, isRigTemplate } from "./rig-templates";
import { isShader } from "./shaders";
import { buildSdfMesh, SDF_MESHERS, type SdfMesher } from "./sdf";
import { isUvMode, projectUvs } from "./uv";
import {
  LOD_LEVEL_NAMES,
  MAX_GROUP_DEPTH,
  MAX_GROUPS,
  MAX_LODS,
  MAX_LOD_LEVELS,
  MAX_RIGS,
  MAX_RIG_BONES,
  NODE_CAP,
  clamp,
  coerceCall,
  defaultAnimation,
  defaultParams,
  deepestGroupForNodes,
  describeScene,
  groupDepth,
  groupNodeIds,
  isGroupAncestor,
  estimateTris,
  isEnvironment,
  isAnimationProperty,
  isExtrude,
  isKit,
  isLathe,
  isPrimitive,
  isRecipe,
  MAX_IMAGE_SOURCE,
  isTexture,
  isShading,
  material,
  mergeMaterial,
  PRIMITIVE_MAX,
  PRIMITIVE_MIN,
  PRIMITIVE_PARAM_KEYS,
  normalizeLods,
  sanitizeProfile,
  sanitizeScene,
  vec3,
  type AnimationValue,
  type RigBone,
  type MaterialSpec,
  type Primitive,
  type SceneDoc,
  type SceneGroup,
  type SceneLod,
  type SceneLodLevel,
  type SceneNode,
  type SceneRig,
  type ToolCall,
  type Vec3,
} from "./types";

export type ComposeStep = { tool: string; note: string; created: string[] };

export type ApplyResult = { scene: SceneDoc; note: string; ok?: boolean; steps?: ComposeStep[] };

function nid(): string {
  return `n${Math.random().toString(36).slice(2, 8)}`;
}

function dot3(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function gid(): string {
  return `g${Math.random().toString(36).slice(2, 8)}`;
}

function lid(): string {
  return `lod${Math.random().toString(36).slice(2, 8)}`;
}

/** Empty leaf groups disappear; parent groups survive through their children. */
function pruneGroups(groups: SceneGroup[]): SceneGroup[] {
  let current = groups;
  for (;;) {
    const parents = new Set(current.map((group) => group.parentId).filter((id): id is string => Boolean(id)));
    const next = current.filter((group) => group.nodeIds.length > 0 || parents.has(group.id));
    if (next.length === current.length) break;
    current = next;
  }
  const kept = new Set(current.map((group) => group.id));
  return current.map((group) => {
    if (!group.parentId || kept.has(group.parentId)) return group;
    return { id: group.id, name: group.name, nodeIds: group.nodeIds };
  });
}

/** Resolve node ids and group ids (including nested descendants) to a node set. */
function nodeIdsForTargets(scene: SceneDoc, values: Iterable<string>): Set<string> {
  const ids = new Set<string>();
  for (const value of values) {
    if (scene.nodes.some((node) => node.id === value)) {
      ids.add(value);
      continue;
    }
    const group = scene.groups.find((item) => item.id === value);
    if (group) for (const id of groupNodeIds(scene.groups, group.id)) ids.add(id);
  }
  return ids;
}

/** Number of group levels below this group. */
function groupHeight(groups: readonly SceneGroup[], groupId: string, seen = new Set<string>()): number {
  if (seen.has(groupId)) return 0;
  seen.add(groupId);
  let height = 0;
  for (const child of groups) {
    if (child.parentId === groupId) height = Math.max(height, 1 + groupHeight(groups, child.id, seen));
  }
  return height;
}

function rgbOf(hex: string): Vec3 {
  const raw = hex.trim().replace(/^#/, "");
  const full = raw.length === 3 ? raw.split("").map((char) => char + char).join("") : raw.padEnd(6, "0").slice(0, 6);
  const value = Number.parseInt(full, 16);
  if (!Number.isFinite(value)) return [0.8, 0.8, 0.8];
  return [((value >> 16) & 255) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255];
}

function cleanName(value: unknown, fallback: string): string {
  if (typeof value !== "string" || !value.trim()) return fallback;
  return value.trim().slice(0, 48);
}

function readSize(args: Record<string, unknown>): number {
  return typeof args.size === "number" && Number.isFinite(args.size) ? args.size : 1;
}

function withDims(shape: Primitive, args: Record<string, unknown>): Record<string, number> {
  const params = defaultParams(shape, readSize(args));
  if (shape === "box" || shape === "plane") {
    if (typeof args.width === "number") params.width = args.width;
    if (typeof args.height === "number") params.height = args.height;
    if (typeof args.depth === "number") params.depth = args.depth;
  }
  if (typeof args.radius === "number") {
    params.radius = args.radius;
    if (shape === "cylinder") {
      params.radiusTop = args.radius;
      params.radiusBottom = args.radius;
    }
  }
  if (shape === "ring" && typeof args.inner === "number") params.inner = args.inner;
  if (typeof args.height === "number" && (shape === "cylinder" || shape === "cone" || shape === "capsule")) {
    params.height = args.height;
    if (shape === "capsule") params.length = args.height;
  }
  for (const key of Object.keys(params)) {
    const n = params[key];
    if (n !== undefined) params[key] = Math.min(PRIMITIVE_MAX, Math.max(PRIMITIVE_MIN, n));
  }
  if (shape === "ring") params.inner = Math.min(params.inner ?? 0.3, (params.radius ?? 0.45) * 0.95);
  return params;
}

type PrimitiveGeometryUpdate = { params: Record<string, number> } | { error: string };

/** Merge only the dimensions the primitive actually uses, clamped to the same range as creation. */
function primitiveGeometry(
  shape: Primitive,
  current: Record<string, number>,
  args: Record<string, unknown>,
): PrimitiveGeometryUpdate {
  const allowed = PRIMITIVE_PARAM_KEYS[shape];
  const next = { ...current };
  let changed = false;
  for (const [key, raw] of Object.entries(args)) {
    if (key === "id" || key === "scene" || key === "session") continue;
    const radiusAlias = shape === "cylinder" && key === "radius";
    if (!allowed.includes(key) && !radiusAlias) return { error: key + " is not a " + shape + " parameter" };
    if (typeof raw !== "number" || !Number.isFinite(raw)) return { error: key + " must be a finite number" };
    const value = Math.min(PRIMITIVE_MAX, Math.max(PRIMITIVE_MIN, raw));
    if (radiusAlias) {
      next.radiusTop = value;
      next.radiusBottom = value;
    } else {
      next[key] = value;
    }
    changed = true;
  }
  if (!changed) return { error: "pass at least one geometry parameter" };
  if (shape === "ring") next.inner = Math.min(next.inner ?? 0.3, (next.radius ?? 0.45) * 0.95);
  return { params: next };
}

function place(args: Record<string, unknown>, fallback: Vec3): Vec3 {
  return vec3(args.position, -40, 40) ?? fallback;
}

function yaw(args: Record<string, unknown>): Vec3 {
  const rot = vec3(args.rotation, -720, 720);
  if (rot) return rot;
  const y = typeof args.yaw === "number" && Number.isFinite(args.yaw) ? args.yaw : 0;
  return [0, y, 0];
}

function readScale(args: Record<string, unknown>): Vec3 {
  const s = vec3(args.scale, -30, 30);
  if (s) return s.map((n) => (Math.abs(n) < 0.05 ? 0.05 : n)) as Vec3;
  const u = typeof args.uniformScale === "number" ? args.uniformScale : 1;
  const n = Math.min(30, Math.max(0.05, Number.isFinite(u) ? u : 1));
  return [n, n, n];
}

function addNode(scene: SceneDoc, node: SceneNode): ApplyResult {
  if (scene.nodes.length >= NODE_CAP) return { scene, note: "node cap reached (72)", ok: false };
  return { scene: { ...scene, nodes: [...scene.nodes, node] }, note: `added ${node.name}` };
}

function makeNode(
  kind: SceneNode["kind"],
  shape: string,
  name: string,
  args: Record<string, unknown>,
  mat: MaterialSpec,
  params: Record<string, number>,
  fallback: Vec3,
): SceneNode {
  return {
    id: nid(),
    name: cleanName(args.name, name),
    kind,
    shape,
    params,
    position: place(args, fallback),
    rotation: yaw(args),
    scale: readScale(args),
    pivot: [0, 0, 0],
    material: mergeMaterial(mat, args.material),
    visible: true,
  };
}

function find(scene: SceneDoc, id: unknown): SceneNode | undefined {
  if (typeof id !== "string") return undefined;
  return scene.nodes.find((node) => node.id === id);
}

function mapNode(scene: SceneDoc, id: string, fn: (node: SceneNode) => SceneNode): SceneDoc {
  return { ...scene, nodes: scene.nodes.map((node) => (node.id === id ? fn(node) : node)) };
}

/** Preset lowpoly nodes store a shape id; materialise its mesh before editing it. */
function meshOf(node: SceneNode): PolyMesh | undefined {
  if (node.mesh) return node.mesh;
  if (node.kind === "lowpoly" && isLowpoly(node.shape)) return lowpolyMesh(node.shape);
  return undefined;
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

/**
 * Scene loading re-drops every custom mesh onto y=0, so seat a piece locally and
 * move its node by the same amount to keep the break where the user made it.
 */
function seatPiece(mesh: SceneNode["mesh"], node: SceneNode): { mesh: NonNullable<SceneNode["mesh"]>; position: Vec3 } {
  if (!mesh) return { mesh: { positions: [], indices: [] }, position: node.position };
  let minY = Infinity;
  for (let i = 1; i < mesh.positions.length; i += 3) if (mesh.positions[i] < minY) minY = mesh.positions[i];
  if (!Number.isFinite(minY) || Math.abs(minY) < 1e-6) return { mesh, position: node.position };
  const offset = rotateEuler([0, minY * node.scale[1], 0], node.rotation);
  return {
    mesh: { ...mesh, positions: mesh.positions.map((value, i) => (i % 3 === 1 ? value - minY : value)) },
    position: [node.position[0] + offset[0], node.position[1] + offset[1], node.position[2] + offset[2]],
  };
}

type Scatter = { origin: Vec3; spread: number; spin: number; seed: number; settle: boolean; tilt: number };

function seededRandom(seed: number): () => number {
  let state = (Math.round(seed) || 1) >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

/** Lowest point of a rotated, scaled mesh relative to its node origin. */
function lowestPoint(mesh: PolyMesh, rotation: Vec3, scale: Vec3): number {
  let lowest = Infinity;
  for (let i = 0; i + 2 < mesh.positions.length; i += 3) {
    const turned = rotateEuler(
      [mesh.positions[i] * scale[0], mesh.positions[i + 1] * scale[1], mesh.positions[i + 2] * scale[2]],
      rotation,
    );
    if (turned[1] < lowest) lowest = turned[1];
  }
  return lowest;
}

function meshCentre(mesh: PolyMesh): Vec3 {
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i + 2 < mesh.positions.length; i += 3) {
    for (let axis = 0; axis < 3; axis += 1) {
      const value = mesh.positions[i + axis];
      if (value < min[axis]) min[axis] = value;
      if (value > max[axis]) max[axis] = value;
    }
  }
  if (!Number.isFinite(min[0])) return [0, 0, 0];
  return [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
}

/** Replace one mesh node with the pieces a cut or shatter produced. */
function replaceWithPieces(
  scene: SceneDoc,
  node: SceneNode,
  pieces: SceneNode["mesh"][],
  kind: "cut" | "shatter",
  dropRig: boolean,
  scatter: Scatter | null,
): ApplyResult {
  const shaped = pieces.filter((piece): piece is NonNullable<SceneNode["mesh"]> => Boolean(piece && piece.indices.length >= 3));
  if (shaped.length === 0) return { scene, note: `${node.name}: ${kind} produced no pieces`, ok: false };
  if (scene.rigs.some((rig) => rig.nodeId === node.id) && !dropRig) {
    return { scene, note: `${node.name} is rigged; remove the rig first or pass dropRig`, ok: false };
  }
  if (scene.nodes.length - 1 + shaped.length > NODE_CAP) return { scene, note: `node cap reached (${NODE_CAP})`, ok: false };
  const used = new Set(scene.nodes.map((item) => item.id));
  const random = scatter ? seededRandom(scatter.seed) : null;
  const created: SceneNode[] = shaped.map((piece, index) => {
    let id = nid();
    while (used.has(id)) id = nid();
    used.add(id);
    const seated = seatPiece(piece, node);
    const suffix = kind === "cut" ? (index === 0 ? "A" : "B") : String(index + 1);
    let position: Vec3 = seated.position;
    let rotation: Vec3 = node.rotation;
    if (scatter && random) {
      // Push each shard away from where its cell sat in the source mesh.
      const centre = meshCentre(seated.mesh);
      const delta: Vec3 = [
        (centre[0] - scatter.origin[0]) * node.scale[0],
        (centre[1] - scatter.origin[1]) * node.scale[1],
        (centre[2] - scatter.origin[2]) * node.scale[2],
      ];
      const world = rotateEuler(delta, node.rotation);
      const length = Math.hypot(world[0], world[1], world[2]);
      const push = scatter.spread * (0.55 + random() * 0.9);
      if (length > 1e-5) {
        position = [
          position[0] + (world[0] / length) * push,
          position[1] + (world[1] / length) * push,
          position[2] + (world[2] / length) * push,
        ];
      } else {
        position = [position[0] + (random() - 0.5) * push, position[1] + random() * push, position[2] + (random() - 0.5) * push];
      }
      rotation = [
        rotation[0] + (random() * 2 - 1) * scatter.spin,
        rotation[1] + (random() * 2 - 1) * scatter.spin,
        rotation[2] + (random() * 2 - 1) * scatter.spin,
      ];
      if (scatter.settle) {
        // Tip the shard, then drop it until its lowest point touches the ground.
        rotation = [
          rotation[0] + (random() * 2 - 1) * scatter.tilt,
          rotation[1],
          rotation[2] + (random() * 2 - 1) * scatter.tilt,
        ];
        const lowest = lowestPoint(seated.mesh, rotation, node.scale);
        if (Number.isFinite(lowest)) position = [position[0], -lowest, position[2]];
      }
    }
    return {
      ...node,
      id,
      name: `${node.name} ${suffix}`.slice(0, 48),
      shape: "custom",
      params: {},
      pivot: [0, 0, 0],
      mesh: seated.mesh,
      position,
      rotation,
    };
  });
  const groups = pruneGroups(
    scene.groups.map((group) =>
      group.nodeIds.includes(node.id)
        ? { ...group, nodeIds: group.nodeIds.flatMap((id) => (id === node.id ? created.map((item) => item.id) : [id])) }
        : group,
    ),
  );
  const tris = created.reduce((sum, item) => sum + (item.mesh?.indices.length ?? 0) / 3, 0);
  return {
    scene: {
      ...scene,
      nodes: [...scene.nodes.filter((item) => item.id !== node.id), ...created],
      groups,
      rigs: dropRig ? scene.rigs.filter((rig) => rig.nodeId !== node.id) : scene.rigs,
    },
    note: `${node.name}: ${created.length} pieces, ${tris.toLocaleString()} tris`,
  };
}

function tetraShard(size: number, random: () => number): PolyMesh {
  const points: Vec3[] = [
    [-1, -1, -1],
    [1, -1, 1],
    [1, 1, -1],
    [-1, 1, 1],
  ];
  const positions: number[] = [];
  for (const point of points) {
    const jitter = 0.75 + random() * 0.5;
    positions.push(point[0] * size * jitter, point[1] * size * jitter, point[2] * size * jitter);
  }
  return { positions, indices: [0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3] };
}

/** Throw small debris shards from a hammer strike without breaking the dented mesh. */
function addHammerSpray(
  scene: SceneDoc,
  node: SceneNode,
  mesh: PolyMesh,
  count: number,
  seed: number,
  at?: Vec3,
): { scene: SceneDoc; added: number } | null {
  const room = NODE_CAP - scene.nodes.length;
  const amount = Math.min(room, Math.max(1, Math.min(12, Math.round(count))));
  if (amount <= 0) return null;
  const random = seededRandom(seed);
  const centre = meshCentre(mesh);
  let top = -Infinity;
  for (let i = 1; i < mesh.positions.length; i += 3) top = Math.max(top, mesh.positions[i]);
  const local = at ?? [centre[0], Number.isFinite(top) ? top : centre[1], centre[2]];
  const offset = rotateEuler([local[0] * node.scale[0], local[1] * node.scale[1], local[2] * node.scale[2]], node.rotation);
  const origin: Vec3 = [node.position[0] + offset[0], node.position[1] + offset[1], node.position[2] + offset[2]];
  const used = new Set(scene.nodes.map((item) => item.id));
  const created: SceneNode[] = [];
  for (let i = 0; i < amount; i += 1) {
    let id = nid();
    while (used.has(id)) id = nid();
    used.add(id);
    const angle = (i / amount) * Math.PI * 2 + random() * 0.8;
    const radius = 0.12 + random() * 0.38;
    const size = 0.65 + random() * 0.75;
    created.push({
      ...node,
      id,
      name: `${node.name} shard ${i + 1}`.slice(0, 48),
      kind: "lowpoly",
      shape: "custom",
      params: {},
      position: [
        origin[0] + Math.cos(angle) * radius,
        origin[1] + (random() - 0.3) * radius,
        origin[2] + Math.sin(angle) * radius,
      ],
      rotation: [random() * 360, random() * 360, random() * 360],
      scale: [size, size, size],
      pivot: [0, 0, 0],
      material: { ...node.material },
      visible: true,
      mesh: tetraShard(0.12, random),
    });
  }
  return { scene: { ...scene, nodes: [...scene.nodes, ...created] }, added: created.length };
}

export async function applyBooleanTool(
  scene: SceneDoc,
  args: Record<string, unknown>,
): Promise<ApplyResult> {
  const engine = args.engine === "bsp" ? "bsp" : args.engine === "manifold" ? "manifold" : "auto";
  if (engine === "bsp") return applyTool(scene, "meshwick_boolean", args);
  if (!isBooleanOp(args.op)) return { scene, note: "meshwick_boolean op must be union, subtract, or intersect", ok: false };
  const idA = typeof args.a === "string" ? args.a : "";
  const idB = typeof args.b === "string" ? args.b : "";
  const a = scene.nodes.find((node) => node.id === idA);
  const b = scene.nodes.find((node) => node.id === idB);
  if (!a || !b) return { scene, note: "meshwick_boolean needs two mesh ids (a and b)", ok: false };
  if (a.id === b.id) return { scene, note: "meshwick_boolean needs two different meshes", ok: false };
  const aWorld = a.mesh ? worldMesh(a) : null;
  const bWorld = b.mesh ? worldMesh(b) : null;
  if (!aWorld || !bWorld) return { scene, note: "meshwick_boolean needs two nodes with meshes", ok: false };
  const keepInputs = args.keepInputs === true;
  if (keepInputs && scene.nodes.length >= NODE_CAP) return { scene, note: `node cap reached (${NODE_CAP})`, ok: false };
  const exact = await booleanMeshesManifold(aWorld, bWorld, args.op);
  if (exact.error || !exact.mesh) {
    if (engine === "auto") {
      const fallback = applyTool(scene, "meshwick_boolean", args);
      return fallback.ok === false
        ? { ...fallback, note: `exact boolean failed (${exact.error ?? "no result"}); ${fallback.note}` }
        : { ...fallback, note: `${fallback.note} (BSP fallback: ${exact.error ?? "no result"})` };
    }
    return { scene, note: exact.error ?? "exact boolean failed", ok: false };
  }
  const fallbackName = args.op === "union" ? "Union" : args.op === "subtract" ? "Difference" : "Intersection";
  const node: SceneNode = {
    ...makeNode("lowpoly", "custom", fallbackName, args, { ...a.material }, {}, [0, 0, 0]),
    mesh: exact.mesh,
  };
  const kept = keepInputs ? scene.nodes : scene.nodes.filter((item) => item.id !== a.id && item.id !== b.id);
  if (kept.length >= NODE_CAP) return { scene, note: `node cap reached (${NODE_CAP})`, ok: false };
  return {
    scene: { ...scene, nodes: [...kept, node] },
    note: `${node.name}: ${args.op} (manifold), ${exact.mesh.indices.length / 3} tris${keepInputs ? "" : ", inputs removed"}`,
  };
}

export function applyTool(scene: SceneDoc, tool: string, args: Record<string, unknown> = {}, depth = 0): ApplyResult {
  switch (tool) {
    case "meshwick_get_scene":
      return { scene, note: describeScene(scene) };
    case "meshwick_load_scene": {
      const loaded = sanitizeScene(args.scene);
      return { scene: loaded, note: `scene loaded: ${loaded.nodes.length} nodes` };
    }
    case "meshwick_clear":
      return { scene: { ...scene, nodes: [], lights: [], groups: [], animation: defaultAnimation(), lods: [], rigs: [] }, note: "cleared" };
    case "meshwick_set_environment": {
      if (typeof args.environment !== "string" || !isEnvironment(args.environment)) {
        return { scene, note: "unknown environment", ok: false };
      }
      return { scene: { ...scene, environment: args.environment }, note: `environment ${args.environment}` };
    }
    case "meshwick_add_primitive": {
      if (typeof args.shape !== "string" || !isPrimitive(args.shape)) return { scene, note: "unknown primitive", ok: false };
      const count = scene.nodes.length;
      const slot: Vec3 = [((count % 4) - 1.5) * 1.35, 0, Math.floor(count / 4) * 1.35];
      const node = makeNode("primitive", args.shape, args.shape, args, material(), withDims(args.shape, args), slot);
      return addNode(scene, node);
    }
    case "meshwick_add_kit": {
      if (typeof args.kit !== "string" || !isKit(args.kit)) return { scene, note: "unknown kit", ok: false };
      const count = scene.nodes.length;
      const slot: Vec3 = [((count % 4) - 1.5) * 1.5, 0, Math.floor(count / 4) * 1.5];
      const node = makeNode("kit", args.kit, args.kit, args, material(KIT_MATERIAL[args.kit]), {}, slot);
      return addNode(scene, node);
    }
    case "meshwick_add_lathe": {
      const preset = args.preset ?? args.shape;
      if (typeof preset !== "string" || !isLathe(preset)) return { scene, note: "unknown lathe", ok: false };
      const node = makeNode("lathe", preset, preset, args, material({ roughness: 0.4 }), {}, [0, 0, 0]);
      return addNode(scene, node);
    }
    case "meshwick_add_extrude": {
      const preset = args.preset ?? args.shape;
      if (typeof preset !== "string" || !isExtrude(preset)) return { scene, note: "unknown extrude", ok: false };
      const node = makeNode("extrude", preset, preset, args, material(), {}, [0, 0, 0]);
      return addNode(scene, node);
    }
    case "meshwick_add_lowpoly": {
      const preset = typeof args.preset === "string" ? args.preset : typeof args.shape === "string" ? args.shape : "";
      const count = scene.nodes.length;
      const slot: Vec3 = [((count % 4) - 1.5) * 1.7, 0, Math.floor(count / 4) * 1.7];
      if (isLowpoly(preset)) {
        const look = LOWPOLY_LOOK[preset];
        const node = makeNode(
          "lowpoly",
          preset,
          preset,
          args,
          material({
            color: look.color,
            ...(look.texture ? { texture: look.texture as MaterialSpec["texture"] } : {}),
            metalness: look.metalness,
            roughness: look.roughness,
          }),
          {},
          slot,
        );
        return addNode(scene, node);
      }
      const mesh = parseCustomMesh(args.vertices ?? args.positions, args.faces ?? args.indices);
      if (!mesh) return { scene, note: "unknown lowpoly. Pass a preset, or vertices and triangle faces.", ok: false };
      const node = makeNode("lowpoly", "custom", typeof args.name === "string" ? args.name : "mesh", args, material({ roughness: 0.72 }), {}, slot);
      return addNode(scene, { ...node, mesh });
    }
    case "meshwick_add_character": {
      const preset = typeof args.preset === "string" ? args.preset : "soldier";
      if (!isCharacter(preset)) return { scene, note: "unknown character preset", ok: false };
      if (scene.nodes.length >= NODE_CAP) return { scene, note: `node cap reached (${NODE_CAP})`, ok: false };
      if (scene.rigs.length >= MAX_RIGS) return { scene, note: `rig cap reached (${MAX_RIGS})`, ok: false };
      const built = buildCharacter({
        height: typeof args.height === "number" ? args.height : undefined,
        build: typeof args.build === "number" ? args.build : undefined,
      });
      const node: SceneNode = {
        id: nid(),
        name: cleanName(args.name, "Soldier"),
        kind: "lowpoly",
        shape: "custom",
        params: {},
        position: place(args, [0, 0, 0]),
        rotation: yaw(args),
        scale: readScale(args),
        pivot: [0, 0, 0],
        material: mergeMaterial(material({ color: "#ffffff", roughness: 0.74, metalness: 0.05 }), args.material),
        visible: true,
        mesh: built.mesh,
      };
      let rigId = `rig${Math.random().toString(36).slice(2, 8)}`;
      while (scene.rigs.some((rig) => rig.id === rigId)) rigId = `rig${Math.random().toString(36).slice(2, 8)}`;
      const rig: SceneRig = {
        id: rigId,
        name: `${node.name} rig`.slice(0, 48),
        nodeId: node.id,
        bones: built.bones,
        keys: [],
        weightOverrides: built.weightOverrides,
      };
      const added = addNode(scene, node);
      if (added.ok === false) return added;
      return {
        scene: { ...added.scene, rigs: [...added.scene.rigs, rig] },
        note: `${node.name}: ${built.mesh.indices.length / 3} tris, ${built.bones.length} bones, vertex colours (${rig.id})`,
      };
    }
    case "meshwick_gear": {
      if (scene.nodes.length >= NODE_CAP) return { scene, note: `node cap reached (${NODE_CAP})`, ok: false };
      const style = typeof args.style === "string" && isGearStyle(args.style) ? args.style : "spur";
      const built = gearMesh({
        style,
        teeth: typeof args.teeth === "number" ? args.teeth : undefined,
        radius: typeof args.radius === "number" ? args.radius : undefined,
        thickness: typeof args.thickness === "number" ? args.thickness : undefined,
        bore: typeof args.bore === "number" ? args.bore : undefined,
      });
      if ("error" in built) return { scene, note: built.error, ok: false };
      const count = scene.nodes.length;
      const slot: Vec3 = [((count % 4) - 1.5) * 1.5, 0, Math.floor(count / 4) * 1.5];
      const node: SceneNode = {
        ...makeNode("lowpoly", "custom", style === "chain" ? "Chain" : "Gear", args, material({ color: "#9aa0a6", roughness: 0.42, metalness: 0.72 }), {}, slot),
        mesh: built.mesh,
      };
      const added = addNode(scene, node);
      if (added.ok === false) return added;
      return { scene: added.scene, note: `${node.name}: ${style === "chain" ? "chain loop" : `${style} gear`}, ${built.mesh.indices.length / 3} tris` };
    }
    case "meshwick_rope": {
      if (scene.nodes.length >= NODE_CAP) return { scene, note: `node cap reached (${NODE_CAP})`, ok: false };
      const built = ropeMesh({
        from: vec3(args.from, -40, 40) ?? undefined,
        to: vec3(args.to, -40, 40) ?? undefined,
        radius: typeof args.radius === "number" ? args.radius : undefined,
        sag: typeof args.sag === "number" ? args.sag : undefined,
        twist: typeof args.twist === "number" ? args.twist : undefined,
        segments: typeof args.segments === "number" ? args.segments : undefined,
        sides: typeof args.sides === "number" ? args.sides : undefined,
      });
      if ("error" in built) return { scene, note: built.error, ok: false };
      const node: SceneNode = {
        ...makeNode("lowpoly", "custom", "Rope", args, material({ color: "#b08968", roughness: 0.86, metalness: 0.02 }), {}, [0, 0, 0]),
        position: [0, 0, 0],
        mesh: built.mesh,
      };
      const added = addNode(scene, node);
      if (added.ok === false) return added;
      return { scene: added.scene, note: `${node.name}: rope, ${built.mesh.indices.length / 3} tris` };
    }
    case "meshwick_sdf": {
      if (scene.nodes.length >= NODE_CAP) return { scene, note: `node cap reached (${NODE_CAP})`, ok: false };
      const mesher = typeof args.mesher === "string" ? args.mesher : "surface_nets";
      if (!(SDF_MESHERS as readonly string[]).includes(mesher)) {
        return { scene, note: `unknown SDF mesher "${mesher}"; use ${SDF_MESHERS.join(" or ")}`, ok: false };
      }
      const built = buildSdfMesh(args.tree, {
        resolution: typeof args.resolution === "number" ? args.resolution : undefined,
        seat: args.seat !== false,
        mesher: mesher as SdfMesher,
      });
      if ("error" in built) return { scene, note: built.error ?? "SDF build failed", ok: false };
      const node: SceneNode = {
        ...makeNode("lowpoly", "custom", "SDF", args, material({ color: "#d5c3a8", roughness: 0.72, metalness: 0.04 }), {}, [0, 0, 0]),
        position: place(args, [0, 0, 0]),
        shading: "smooth",
        mesh: built.mesh,
      };
      const added = addNode(scene, node);
      if (added.ok === false) return added;
      return {
        scene: added.scene,
        note: `${node.name}: ${built.triangles.toLocaleString()} tris from ${built.nodes} SDF nodes at ${built.resolution}³ with ${built.mesher === "dual_contouring" ? "dual contouring" : "Surface Nets"}`,
      };
    }
    case "meshwick_png_3d": {
      if (scene.nodes.length >= NODE_CAP) return { scene, note: `node cap reached (${NODE_CAP})`, ok: false };
      const preset = typeof args.preset === "string" ? getImagePreset(args.preset) : undefined;
      if (args.preset !== undefined && !preset) return { scene, note: "unknown image preset", ok: false };
      const image = typeof args.image === "string" && args.image.trim() ? args.image : preset?.image;
      if (!image) return { scene, note: "meshwick_png_3d needs a PNG data URL in image, or a preset", ok: false };
      const mode = typeof args.mode === "string" && isImageMode(args.mode) ? args.mode : preset?.mode ?? "relief";
      const built = imageToMesh(image, {
        mode,
        size: typeof args.size === "number" ? args.size : undefined,
        thickness: typeof args.thickness === "number" ? args.thickness : preset?.thickness,
        resolution: typeof args.resolution === "number" ? args.resolution : preset?.resolution,
        threshold: typeof args.threshold === "number" ? args.threshold : undefined,
        erosion: typeof args.erosion === "number" ? args.erosion : undefined,
        inflate: typeof args.inflate === "number" ? args.inflate : preset?.inflate,
        seam: typeof args.seam === "number" ? args.seam : preset?.seam,
        weld: typeof args.weld === "number" ? args.weld : preset?.weld,
        smoothingSteps: typeof args.smoothingSteps === "number" ? args.smoothingSteps : undefined,
        bevel: typeof args.bevel === "number" ? args.bevel : preset?.bevel,
        decimate: typeof args.decimate === "number" ? args.decimate : undefined,
        palette: Array.isArray(args.palette)
          ? args.palette.filter((color): color is string => typeof color === "string")
          : preset?.palette,
      });
      if (!built.ok) return { scene, note: built.note, ok: false };
      const count = scene.nodes.length;
      const slot: Vec3 = [((count % 4) - 1.5) * 1.5, 0, Math.floor(count / 4) * 1.5];
      const node: SceneNode = {
        id: nid(),
        name: cleanName(args.name, preset?.label ?? `PNG ${mode}`),
        kind: "lowpoly",
        shape: "custom",
        params: {},
        position: place(args, slot),
        rotation: yaw(args),
        scale: readScale(args),
        pivot: [0, 0, 0],
        material: mergeMaterial(material({ color: "#ffffff", roughness: 0.72, metalness: 0.04 }), args.material),
        visible: true,
        mesh: built.result.mesh,
      };
      const added = addNode(scene, node);
      if (added.ok === false) return added;
      return {
        scene: added.scene,
        note: `${node.name}: ${built.result.tris} tris from a ${built.result.cols}x${built.result.rows} grid (${mode}, ${built.result.width.toFixed(2)}x${built.result.height.toFixed(2)} m)`,
      };
    }
    case "meshwick_image_mask": {
      const node = find(scene, args.id);
      if (!node) return { scene, note: "node not found", ok: false };
      const mesh = meshOf(node);
      if (!mesh) return { scene, note: "mask needs a lowpoly or character mesh", ok: false };
      if (args.clear === true) {
        if (!mesh.mask?.length) return { scene, note: `${node.name}: no sculpt mask to clear` };
        const next = { ...mesh };
        delete next.mask;
        return {
          scene: {
            ...scene,
            nodes: scene.nodes.map((item) => (item.id === node.id ? { ...item, shape: "custom", params: {}, mesh: next } : item)),
          },
          note: `${node.name}: sculpt mask cleared`,
        };
      }
      if (typeof args.image !== "string" || !args.image.trim()) return { scene, note: "meshwick_image_mask needs a PNG data URL in image, or clear true", ok: false };
      const masked = maskMesh(mesh, args.image, {
        threshold: typeof args.threshold === "number" ? args.threshold : undefined,
        invert: args.invert === true,
      });
      if ("error" in masked) return { scene, note: masked.error, ok: false };
      return {
        scene: {
          ...scene,
          nodes: scene.nodes.map((item) => (item.id === node.id ? { ...item, shape: "custom", params: {}, mesh: masked.mesh } : item)),
        },
        note: `${node.name}: ${masked.free} vertices free, ${masked.pinned} pinned by the PNG alpha mask`,
      };
    }
    case "meshwick_displace": {
      const node = find(scene, args.id);
      if (!node) return { scene, note: "node not found", ok: false };
      const mesh = meshOf(node);
      if (!mesh) return { scene, note: "displace needs a lowpoly or character mesh", ok: false };
      if (typeof args.image !== "string" || !args.image.trim()) return { scene, note: "meshwick_displace needs a PNG data URL in image", ok: false };
      const displaced = displaceMesh(mesh, args.image, {
        amount: typeof args.amount === "number" ? args.amount : undefined,
        axis: args.axis === "y" ? "y" : args.axis === "normals" ? "normals" : undefined,
        channel: args.channel === "alpha" ? "alpha" : args.channel === "luminance" ? "luminance" : undefined,
        mask: typeof args.mask === "boolean" ? args.mask : undefined,
      });
      if ("error" in displaced) return { scene, note: displaced.error, ok: false };
      return {
        scene: {
          ...scene,
          nodes: scene.nodes.map((item) => (item.id === node.id ? { ...item, shape: "custom", params: {}, mesh: displaced.mesh } : item)),
        },
        note: `${node.name}: displaced ${displaced.minimum.toFixed(2)} to ${displaced.maximum.toFixed(2)} m along ${args.axis === "y" ? "Y" : "normals"}`,
      };
    }
    case "meshwick_palette": {
      const node = find(scene, args.id);
      if (!node) return { scene, note: "node not found", ok: false };
      const mesh = meshOf(node);
      if (!mesh) return { scene, note: "palette needs a lowpoly or character mesh", ok: false };
      if (!Array.isArray(args.colors) || !args.colors.length) return { scene, note: "meshwick_palette needs colors as hex strings", ok: false };
      const snapped = paletteMesh(
        mesh,
        args.colors.filter((value): value is string => typeof value === "string"),
        { dither: args.dither === true },
      );
      if ("error" in snapped) return { scene, note: snapped.error, ok: false };
      return {
        scene: {
          ...scene,
          nodes: scene.nodes.map((item) => (item.id === node.id ? { ...item, shape: "custom", params: {}, mesh: snapped.mesh } : item)),
        },
        note: `${node.name}: vertex colours snapped to ${snapped.used} of ${args.colors.length} palette colours`,
      };
    }
    case "meshwick_explode": {
      const node = find(scene, args.id);
      if (!node) return { scene, note: "node not found", ok: false };
      const mesh = meshOf(node);
      if (!mesh) return { scene, note: "explode needs a lowpoly or character mesh", ok: false };
      const rig = scene.rigs.find((item) => item.nodeId === node.id);
      if (rig && args.dropRig !== true) {
        return { scene, note: "explode would break the rig; pass dropRig true to split it anyway", ok: false };
      }
      const mode = typeof args.mode === "string" && isExplodeMode(args.mode) ? args.mode : "islands";
      const built = explodeMesh(mesh, {
        mode,
        distance: typeof args.distance === "number" ? args.distance : undefined,
        seed: typeof args.seed === "number" ? args.seed : undefined,
        max: typeof args.max === "number" ? args.max : undefined,
      });
      if ("error" in built) return { scene, note: built.error, ok: false };
      if (scene.nodes.length - 1 + built.pieces.length > NODE_CAP) {
        return { scene, note: `exploding into ${built.pieces.length} pieces would exceed the node cap (${NODE_CAP})`, ok: false };
      }
      const pieces: SceneNode[] = built.pieces.map((piece, index) => {
        const local: Vec3 = [
          piece.offset[0] * node.scale[0],
          piece.offset[1] * node.scale[1],
          piece.offset[2] * node.scale[2],
        ];
        const turned = rotateEuler(local, node.rotation);
        return {
          ...node,
          id: nid(),
          name: `${node.name} ${index + 1}`.slice(0, 48),
          shape: "custom",
          params: {},
          pivot: [0, 0, 0],
          mesh: piece.mesh,
          position: [node.position[0] + turned[0], node.position[1] + turned[1], node.position[2] + turned[2]],
        };
      });
      const at = scene.nodes.findIndex((item) => item.id === node.id);
      const nodes = [...scene.nodes.slice(0, at), ...pieces, ...scene.nodes.slice(at + 1)];
      const groups = pruneGroups(
        scene.groups.map((item) => ({ ...item, nodeIds: item.nodeIds.filter((nodeId) => nodeId !== node.id) })),
      );
      const rigs = scene.rigs.filter((item) => item.nodeId !== node.id);
      return {
        scene: { ...scene, nodes, groups, rigs },
        note: `${node.name}: exploded into ${pieces.length} ${mode === "faces" ? "faces" : "islands"}${args.distance === 0 ? " in place" : ""}`,
      };
    }
    case "meshwick_scatter": {
      const ids = Array.isArray(args.ids) ? args.ids.filter((value): value is string => typeof value === "string") : [];
      const sources = scene.nodes.filter((node) => ids.includes(node.id) && node.mesh);
      if (!sources.length) return { scene, note: "meshwick_scatter needs one or more mesh ids", ok: false };
      const count = Math.round(clamp(args.count, 1, 48, 12));
      const radius = clamp(args.radius, 0.1, 20, 3);
      const seed = Math.round(typeof args.seed === "number" ? args.seed : 7) >>> 0;
      const scaleJitter = clamp(args.scaleJitter, 0, 0.8, 0.15);
      const spin = clamp(args.spin, 0, 360, 360);
      const origin = vec3(args.center, -40, 40) ?? [0, 0, 0];
      const total = count * sources.length;
      if (scene.nodes.length + total > NODE_CAP) {
        return { scene, note: `scattering ${total} copies would exceed the node cap (${NODE_CAP})`, ok: false };
      }
      let state = seed;
      const random = () => {
        state = (state * 1664525 + 1013904223) >>> 0;
        return state / 4294967296;
      };
      const added: SceneNode[] = [];
      for (let copy = 0; copy < count; copy += 1) {
        for (const source of sources) {
          const angle = random() * Math.PI * 2;
          const distance = Math.sqrt(random()) * radius;
          const factor = 1 + (random() * 2 - 1) * scaleJitter;
          const yawTurn = (random() * 2 - 1) * spin;
          added.push({
            ...source,
            id: nid(),
            name: `${source.name} ${copy + 1}`.slice(0, 48),
            position: [
              origin[0] + Math.cos(angle) * distance,
              origin[1],
              origin[2] + Math.sin(angle) * distance,
            ],
            rotation: [source.rotation[0], source.rotation[1] + yawTurn, source.rotation[2]],
            scale: [source.scale[0] * factor, source.scale[1] * factor, source.scale[2] * factor],
          });
        }
      }
      return {
        scene: { ...scene, nodes: [...scene.nodes, ...added] },
        note: `scattered ${total} copies of ${sources.length} mesh${sources.length === 1 ? "" : "es"} within ${radius} m`,
      };
    }
    case "meshwick_path_array": {
      const ids = Array.isArray(args.ids) ? args.ids.filter((value): value is string => typeof value === "string") : [];
      const sources = scene.nodes.filter((node) => ids.includes(node.id) && node.mesh);
      if (!sources.length) return { scene, note: "meshwick_path_array needs one or more mesh ids", ok: false };
      const rawPoints = Array.isArray(args.points) ? args.points : [];
      const points: Vec3[] = [];
      for (const raw of rawPoints) {
        if (!Array.isArray(raw) || raw.length !== 3) continue;
        if (!raw.every((value) => typeof value === "number" && Number.isFinite(value))) continue;
        points.push([raw[0], raw[1], raw[2]]);
      }
      if (points.length < 2) return { scene, note: "meshwick_path_array needs at least two path points", ok: false };
      const count = Math.round(clamp(args.count, 2, 48, 6));
      const align = args.align !== false;
      const smooth = Math.round(clamp(args.smooth, 0, 8, 0));
      const scaleEnd = clamp(args.scaleEnd, 0.05, 4, 1);
      const total = count * sources.length;
      if (scene.nodes.length + total > NODE_CAP) {
        return { scene, note: `arraying ${total} copies would exceed the node cap (${NODE_CAP})`, ok: false };
      }
      const distance = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
      const dense: Vec3[] = [];
      if (smooth > 0) {
        const steps = smooth + 1;
        for (let i = 0; i < points.length - 1; i += 1) {
          const p0 = points[Math.max(0, i - 1)];
          const p1 = points[i];
          const p2 = points[i + 1];
          const p3 = points[Math.min(points.length - 1, i + 2)];
          for (let step = 0; step < steps; step += 1) {
            const t = step / steps;
            const t2 = t * t;
            const t3 = t2 * t;
            dense.push([
              0.5 * (2 * p1[0] + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
              0.5 * (2 * p1[1] + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3),
              0.5 * (2 * p1[2] + (-p0[2] + p2[2]) * t + (2 * p0[2] - 5 * p1[2] + 4 * p2[2] - p3[2]) * t2 + (-p0[2] + 3 * p1[2] - 3 * p2[2] + p3[2]) * t3),
            ]);
          }
        }
        dense.push(points[points.length - 1]);
      } else {
        dense.push(...points);
      }
      const lengths: number[] = [0];
      for (let i = 1; i < dense.length; i += 1) lengths.push(lengths[i - 1] + distance(dense[i - 1], dense[i]));
      const span = lengths[lengths.length - 1];
      if (span < 1e-6) return { scene, note: "meshwick_path_array path has no length", ok: false };
      const sampleAt = (t: number) => {
        const target = Math.min(span, Math.max(0, t * span));
        let segment = 1;
        while (segment < lengths.length - 1 && lengths[segment] < target) segment += 1;
        const from = dense[segment - 1];
        const to = dense[segment];
        const run = lengths[segment] - lengths[segment - 1];
        const local = run < 1e-9 ? 0 : (target - lengths[segment - 1]) / run;
        const point: Vec3 = [
          from[0] + (to[0] - from[0]) * local,
          from[1] + (to[1] - from[1]) * local,
          from[2] + (to[2] - from[2]) * local,
        ];
        const tangent: Vec3 = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
        const length = Math.hypot(tangent[0], tangent[1], tangent[2]) || 1;
        return { point, tangent: [tangent[0] / length, tangent[1] / length, tangent[2] / length] };
      };
      const added: SceneNode[] = [];
      for (let copy = 0; copy < count; copy += 1) {
        const t = count === 1 ? 0 : copy / (count - 1);
        const { point, tangent } = sampleAt(t);
        const factor = 1 + (scaleEnd - 1) * t;
        const yaw = align ? (Math.atan2(tangent[0], tangent[2]) * 180) / Math.PI : 0;
        for (const source of sources) {
          added.push({
            ...source,
            id: nid(),
            name: `${source.name} ${copy + 1}`.slice(0, 48),
            position: point,
            rotation: [source.rotation[0], source.rotation[1] + yaw, source.rotation[2]],
            scale: [source.scale[0] * factor, source.scale[1] * factor, source.scale[2] * factor],
          });
        }
      }
      return {
        scene: { ...scene, nodes: [...scene.nodes, ...added] },
        note: `arrayed ${total} copies along a ${points.length}-point path`,
      };
    }
    case "meshwick_stats": {
      const id = typeof args.id === "string" ? args.id : "";
      if (id) {
        const node = scene.nodes.find((item) => item.id === id);
        if (!node || !node.mesh) return { scene, note: "meshwick_stats needs a mesh id", ok: false };
        const stats = meshStats(node.mesh);
        return { scene, note: JSON.stringify({ id: node.id, name: node.name, ...stats }) };
      }
      const meshes = scene.nodes.filter((node) => node.mesh);
      const summary = meshes.map((node) => {
        const stats = meshStats(node.mesh!);
        return { id: node.id, name: node.name, vertices: stats.vertices, triangles: stats.triangles, watertight: stats.watertight };
      });
      return {
        scene,
        note: JSON.stringify({
          nodes: scene.nodes.length,
          meshes: meshes.length,
          vertices: summary.reduce((sum, item) => sum + item.vertices, 0),
          triangles: summary.reduce((sum, item) => sum + item.triangles, 0),
          items: summary,
        }),
      };
    }
    case "meshwick_validate": {
      const id = typeof args.id === "string" ? args.id : "";
      let targets;
      if (id) {
        const node = scene.nodes.find((item) => item.id === id);
        if (!node || !node.mesh) return { scene, note: "meshwick_validate needs a mesh id", ok: false };
        targets = [node];
      } else {
        targets = scene.nodes.filter((node) => node.mesh);
      }
      const issues = targets.flatMap((node) =>
        validateMesh(node.mesh!).map((issue) => ({ id: node.id, name: node.name, ...issue })),
      );
      return {
        scene,
        note: JSON.stringify({ checked: targets.length, clean: issues.length === 0, issues }),
      };
    }
    case "meshwick_repair": {
      const node = find(scene, args.id);
      if (!node) return { scene, note: "node not found", ok: false };
      const source = meshOf(node);
      if (!source) {
        return {
          scene,
          note: "repair needs a lowpoly or character mesh; primitives and imported models have no editable geometry",
          ok: false,
        };
      }
      const rig = scene.rigs.find((item) => item.nodeId === node.id);
      if (rig && args.dropRig !== true) {
        return { scene, note: `${node.name} is rigged; pass dropRig true to repair and remove the rig`, ok: false };
      }
      const result = repairMesh(source, {
        weldTolerance: typeof args.weldTolerance === "number" ? args.weldTolerance : undefined,
        fillHoles: args.fillHoles !== false,
        maxHoleEdges: typeof args.maxHoleEdges === "number" ? args.maxHoleEdges : undefined,
        minShellFaces: typeof args.minShellFaces === "number" ? args.minShellFaces : undefined,
      });
      if ("error" in result) return { scene, note: result.error, ok: false };
      let next = mapNode(scene, node.id, (current) => ({
        ...current,
        mesh: result.mesh,
        ...(current.mesh ? {} : { shape: "custom", params: {} }),
      }));
      if (rig) next = { ...next, rigs: next.rigs.filter((item) => item.nodeId !== node.id) };
      return { scene: next, note: JSON.stringify(result.report) };
    }
    case "meshwick_check": {
      const id = typeof args.id === "string" ? args.id : "";
      const node = scene.nodes.find((item) => item.id === id);
      if (!node) return { scene, note: "meshwick_check needs a mesh id", ok: false };
      const mesh = meshOf(node);
      if (!mesh) return { scene, note: "meshwick_check needs a lowpoly or character mesh", ok: false };
      const contract = args.contract && typeof args.contract === "object" ? (args.contract as Record<string, unknown>) : args;
      const rawSize = Array.isArray(contract.size) ? contract.size : null;
      const size =
        rawSize && rawSize.length === 3 && rawSize.every((value) => typeof value === "number" && Number.isFinite(value))
          ? (rawSize as Vec3)
          : undefined;
      const report = checkMesh(mesh, {
        maxTriangles: typeof contract.maxTriangles === "number" ? contract.maxTriangles : undefined,
        watertight: contract.watertight === true,
        ground: contract.ground === true,
        size,
        tolerance: typeof contract.tolerance === "number" ? contract.tolerance : undefined,
        minWall: typeof contract.minWall === "number" ? contract.minWall : undefined,
      });
      return { scene, note: JSON.stringify({ id: node.id, name: node.name, ...report }) };
    }
    case "meshwick_bake_impostor": {
      const id = typeof args.id === "string" ? args.id : "";
      const node = scene.nodes.find((item) => item.id === id && item.mesh);
      if (!node || !node.mesh) return { scene, note: "meshwick_bake_impostor needs a mesh id", ok: false };
      const built = bakeImpostor(node, {
        size: typeof args.size === "number" ? args.size : undefined,
        elevation: typeof args.elevation === "number" ? args.elevation : undefined,
      });
      if (built.error || !built.image) return { scene, note: built.error ?? "impostor bake failed", ok: false };
      return {
        scene,
        note: JSON.stringify({
          id: node.id,
          name: node.name,
          views: built.views,
          viewSize: built.viewSize,
          width: built.width,
          height: built.height,
          bytes: built.bytes,
          image: built.image,
        }),
      };
    }
    case "meshwick_joint_fill": {
      const id = typeof args.id === "string" ? args.id : "";
      const node = scene.nodes.find((item) => item.id === id && item.mesh);
      if (!node || !node.mesh) return { scene, note: "meshwick_joint_fill needs a rigged mesh id", ok: false };
      const rig = findRigForNode(scene.rigs, node.id);
      if (!rig) return { scene, note: "meshwick_joint_fill needs a node with a rig", ok: false };
      const built = fillJoints(node, rig, {
        bone: typeof args.bone === "string" ? args.bone : undefined,
        scale: typeof args.scale === "number" ? args.scale : undefined,
        sides: typeof args.sides === "number" ? args.sides : undefined,
        rings: typeof args.rings === "number" ? args.rings : undefined,
      });
      if (built.error || !built.mesh || !built.weightOverrides) return { scene, note: built.error ?? "joint fill failed", ok: false };
      const nodes = scene.nodes.map((item) => (item.id === node.id ? { ...item, mesh: built.mesh! } : item));
      const rigs = scene.rigs.map((item) =>
        item.id === rig.id ? { ...item, weightOverrides: built.weightOverrides } : item,
      );
      return {
        scene: { ...scene, nodes, rigs },
        note: `${node.name}: ${built.caps} joint cap${built.caps === 1 ? "" : "s"}, ${built.mesh.indices.length / 3} tris total`,
      };
    }
    case "meshwick_silhouette": {
      const id = typeof args.id === "string" ? args.id : "";
      const node = scene.nodes.find((item) => item.id === id && item.mesh);
      if (!node || !node.mesh) return { scene, note: "meshwick_silhouette needs a mesh id", ok: false };
      const bins = Math.round(clamp(args.bins, 8, 64, 16));
      const built = analyzeSilhouette(node, bins);
      if (built.error || !built.report) return { scene, note: built.error ?? "silhouette failed", ok: false };
      return { scene, note: JSON.stringify(built.report) };
    }
    case "meshwick_paint_rule": {
      const id = typeof args.id === "string" ? args.id : "";
      const target = scene.nodes.find((node) => node.id === id && node.mesh);
      if (!target || !target.mesh) return { scene, note: "meshwick_paint_rule needs a mesh id", ok: false };
      if (typeof args.rule === "string" && !isPaintRule(args.rule)) {
        return { scene, note: "meshwick_paint_rule rule must be height, slope, noise, or variation", ok: false };
      }
      const built = paintMesh(target, {
        rule: isPaintRule(args.rule) ? args.rule : undefined,
        from: typeof args.from === "string" ? args.from : undefined,
        to: typeof args.to === "string" ? args.to : undefined,
        seed: typeof args.seed === "number" ? args.seed : undefined,
        scale: typeof args.scale === "number" ? args.scale : undefined,
      });
      if (built.error || !built.mesh) return { scene, note: built.error ?? "paint failed", ok: false };
      const mesh = built.mesh;
      const nodes = scene.nodes.map((node) =>
        node.id === target.id ? { ...node, material: { ...node.material, color: "#ffffff" }, mesh } : node,
      );
      return { scene: { ...scene, nodes }, note: `${target.name}: ${isPaintRule(args.rule) ? args.rule : "height"} paint` };
    }
    case "meshwick_collision": {
      const id = typeof args.id === "string" ? args.id : "";
      const source = scene.nodes.find((node) => node.id === id && node.mesh);
      if (!source || !source.mesh) return { scene, note: "meshwick_collision needs a mesh id", ok: false };
      if (!isCollisionShape(args.shape)) return { scene, note: "meshwick_collision shape must be box, hull, or capsule", ok: false };
      if (scene.nodes.length >= NODE_CAP) return { scene, note: `node cap reached (${NODE_CAP})`, ok: false };
      const built = collisionMesh(source, args.shape, {
        detail: typeof args.detail === "number" ? args.detail : undefined,
        sides: typeof args.sides === "number" ? args.sides : undefined,
        rings: typeof args.rings === "number" ? args.rings : undefined,
      });
      if (built.error || !built.mesh) return { scene, note: built.error ?? "collision build failed", ok: false };
      const fallback = args.shape === "box" ? "Box proxy" : args.shape === "capsule" ? "Capsule proxy" : "Hull proxy";
      const node: SceneNode = {
        ...makeNode("lowpoly", "custom", fallback, args, material({ color: "#5bc0eb", opacity: 0.35, roughness: 0.95, metalness: 0 }), {}, [0, 0, 0]),
        mesh: built.mesh,
      };
      const added = addNode(scene, node);
      if (added.ok === false) return added;
      return {
        scene: added.scene,
        note: `${node.name}: ${args.shape} proxy for ${source.name}, ${built.mesh.indices.length / 3} tris`,
      };
    }
    case "meshwick_boolean": {
      if (!isBooleanOp(args.op)) return { scene, note: "meshwick_boolean op must be union, subtract, or intersect", ok: false };
      const idA = typeof args.a === "string" ? args.a : "";
      const idB = typeof args.b === "string" ? args.b : "";
      const a = scene.nodes.find((node) => node.id === idA);
      const b = scene.nodes.find((node) => node.id === idB);
      if (!a || !b) return { scene, note: "meshwick_boolean needs two mesh ids (a and b)", ok: false };
      if (a.id === b.id) return { scene, note: "meshwick_boolean needs two different meshes", ok: false };
      if (!a.mesh || !b.mesh) return { scene, note: "meshwick_boolean needs two nodes with meshes", ok: false };
      const keepInputs = args.keepInputs === true;
      if (keepInputs && scene.nodes.length >= NODE_CAP) return { scene, note: `node cap reached (${NODE_CAP})`, ok: false };
      const aWorld = worldMesh(a);
      const bWorld = worldMesh(b);
      if (!aWorld || !bWorld) return { scene, note: "meshwick_boolean needs two nodes with meshes", ok: false };
      const built = booleanMeshes(aWorld, bWorld, args.op);
      if (built.error || !built.mesh) return { scene, note: built.error ?? "boolean failed", ok: false };
      const fallback = args.op === "union" ? "Union" : args.op === "subtract" ? "Difference" : "Intersection";
      const node: SceneNode = {
        ...makeNode("lowpoly", "custom", fallback, args, { ...a.material }, {}, [0, 0, 0]),
        mesh: built.mesh,
      };
      const kept = keepInputs ? scene.nodes : scene.nodes.filter((item) => item.id !== a.id && item.id !== b.id);
      if (kept.length >= NODE_CAP) return { scene, note: `node cap reached (${NODE_CAP})`, ok: false };
      return {
        scene: { ...scene, nodes: [...kept, node] },
        note: `${node.name}: ${args.op}, ${built.mesh.indices.length / 3} tris${keepInputs ? "" : ", inputs removed"}`,
      };
    }
    case "meshwick_attach": {
      const propId = typeof args.id === "string" ? args.id : "";
      const prop = scene.nodes.find((node) => node.id === propId);
      if (!prop) return { scene, note: "meshwick_attach needs a prop id", ok: false };
      const rigRef = typeof args.rig === "string" ? args.rig : "";
      const rig = scene.rigs.find((item) => item.id === rigRef) ?? scene.rigs.find((item) => item.nodeId === rigRef);
      if (!rig) return { scene, note: "meshwick_attach needs a rig id or rigged node id", ok: false };
      const rigNode = scene.nodes.find((node) => node.id === rig.nodeId);
      if (!rigNode) return { scene, note: "that rig has no mesh node in the scene", ok: false };
      const placed = attachToBone(prop, rig, rigNode, {
        bone: typeof args.bone === "string" ? args.bone : undefined,
        time: typeof args.time === "number" ? args.time : undefined,
        offset: args.offset,
        rotation: args.rotation,
      });
      if (placed.error || !placed.node) return { scene, note: placed.error ?? "attach failed", ok: false };
      if (rigNode.id === prop.id) return { scene, note: "meshwick_attach cannot socket a rig into itself", ok: false };
      const nodes = scene.nodes.map((node) => (node.id === prop.id ? placed.node! : node));
      return {
        scene: { ...scene, nodes },
        note: `${prop.name} socketed to ${rig.name}:${placed.bone?.name ?? "bone"}`,
      };
    }
    case "meshwick_erode": {
      const targetId = typeof args.id === "string" ? args.id : "";
      const target = scene.nodes.find((node) => node.id === targetId && node.mesh);
      if (!target || !target.mesh) return { scene, note: "meshwick_erode needs a mesh id", ok: false };
      if (typeof args.mode === "string" && !isErodeMode(args.mode)) {
        return { scene, note: "meshwick_erode mode must be thermal, hydraulic, or both", ok: false };
      }
      const built = erodeMesh(target.mesh, {
        mode: isErodeMode(args.mode) ? args.mode : undefined,
        iterations: typeof args.iterations === "number" ? args.iterations : undefined,
        talus: typeof args.talus === "number" ? args.talus : undefined,
        strength: typeof args.strength === "number" ? args.strength : undefined,
        flow: typeof args.flow === "number" ? args.flow : undefined,
        smooth: typeof args.smooth === "number" ? args.smooth : undefined,
      });
      if (built.error || !built.mesh) return { scene, note: built.error ?? "erosion failed", ok: false };
      const mesh = built.mesh;
      const nodes = scene.nodes.map((node) => (node.id === target.id ? { ...node, mesh } : node));
      return {
        scene: { ...scene, nodes },
        note: `${target.name}: ${isErodeMode(args.mode) ? args.mode : "both"} erosion, y only`,
      };
    }
    case "meshwick_drape": {
      const targetId = typeof args.id === "string" ? args.id : "";
      const target = scene.nodes.find((node) => node.id === targetId && node.mesh);
      if (!target || !target.mesh) return { scene, note: "meshwick_drape needs a target mesh id", ok: false };
      if (scene.nodes.length >= NODE_CAP) return { scene, note: `node cap reached (${NODE_CAP})`, ok: false };
      const built = drapeMesh(target.mesh, {
        size: typeof args.size === "number" ? args.size : undefined,
        resolution: typeof args.resolution === "number" ? args.resolution : undefined,
        steps: typeof args.steps === "number" ? args.steps : undefined,
        stiffness: typeof args.stiffness === "number" ? args.stiffness : undefined,
        thickness: typeof args.thickness === "number" ? args.thickness : undefined,
        seed: typeof args.seed === "number" ? args.seed : undefined,
      });
      if (built.error || !built.mesh) return { scene, note: built.error ?? "drape failed", ok: false };
      const node: SceneNode = {
        ...makeNode("lowpoly", "custom", "Cloth", args, material({ color: "#cbb79b", roughness: 0.96, metalness: 0.01 }), {}, [0, 0, 0]),
        mesh: built.mesh,
      };
      const added = addNode(scene, node);
      if (added.ok === false) return added;
      return { scene: added.scene, note: `${node.name}: draped over ${target.name}, ${built.mesh.indices.length / 3} tris` };
    }
    case "meshwick_merge": {
      const ids = Array.isArray(args.ids) ? args.ids.filter((value): value is string => typeof value === "string") : [];
      const targets = scene.nodes.filter((node) => ids.includes(node.id) && node.mesh);
      if (targets.length < 2) return { scene, note: "meshwick_merge needs two or more meshes", ok: false };
      const merged = mergeMeshes(
        targets.map((node) => ({
          mesh: node.mesh as PolyMesh,
          position: node.position,
          rotation: node.rotation,
          scale: node.scale,
          color: rgbOf(node.material.color),
        })),
      );
      const verts = merged.positions.length / 3;
      const tris = merged.indices.length / 3;
      if (verts > MAX_POLY_VERTICES || tris > MAX_POLY_TRIANGLES) {
        return { scene, note: `merging would need ${verts} vertices and ${tris} triangles; the caps are ${MAX_POLY_VERTICES} and ${MAX_POLY_TRIANGLES}`, ok: false };
      }
      const first = targets[0];
      const node: SceneNode = {
        id: nid(),
        name: cleanName(args.name, `${first.name} merged`),
        kind: "lowpoly",
        shape: "custom",
        params: {},
        position: [0, 0, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
        pivot: [0, 0, 0],
        material: first.material,
        visible: true,
        mesh: merged,
      };
      const removed = new Set(targets.map((item) => item.id));
      const nodes = [...scene.nodes.filter((item) => !removed.has(item.id)), node];
      const groups = pruneGroups(
        scene.groups.map((item) => ({ ...item, nodeIds: item.nodeIds.filter((nodeId) => !removed.has(nodeId)) })),
      );
      const rigs = scene.rigs.filter((item) => !removed.has(item.nodeId));
      return {
        scene: { ...scene, nodes, groups, rigs },
        note: `merged ${targets.length} meshes into ${tris} tris`,
      };
    }
    case "meshwick_sculpt": {
      const node = find(scene, args.id);
      if (!node) return { scene, note: "node not found", ok: false };
      const mesh = meshOf(node);
      if (!mesh) return { scene, note: "sculpt needs a lowpoly or character mesh", ok: false };
      if (!isSculptOp(args.op)) return { scene, note: "unknown sculpt op", ok: false };
      const shaped = sculptMesh(mesh, {
        op: args.op,
        amount: typeof args.amount === "number" ? args.amount : undefined,
        levels: typeof args.levels === "number" ? args.levels : undefined,
        iterations: typeof args.iterations === "number" ? args.iterations : undefined,
        axis: args.axis === "x" || args.axis === "y" || args.axis === "z" ? args.axis : undefined,
        seed: typeof args.seed === "number" ? args.seed : undefined,
        pin: args.pin === "base" ? "base" : undefined,
        smooth: args.smooth === true,
        at: vec3(args.at, -40, 40) ?? undefined,
        radius: typeof args.radius === "number" ? args.radius : undefined,
        ratio: typeof args.ratio === "number" ? args.ratio : undefined,
        target: typeof args.target === "number" ? args.target : undefined,
        offset: typeof args.offset === "number" ? args.offset : undefined,
        resolidify: args.resolidify === true,
        thickness: typeof args.thickness === "number" ? args.thickness : undefined,
      });
      if ("error" in shaped) return { scene, note: shaped.error, ok: false };
      let rigs = scene.rigs;
      let dropped = 0;
      const rebuilt = args.op === "subdivide" || args.op === "decimate" || args.op === "solidify" || (args.op === "melt" && args.resolidify === true);
      if (rebuilt) {
        dropped = scene.rigs.find((rig) => rig.nodeId === node.id)?.weightOverrides?.length ?? 0;
        rigs = scene.rigs.map((rig) => {
          if (rig.nodeId !== node.id || !rig.weightOverrides?.length) return rig;
          const copy = { ...rig };
          delete copy.weightOverrides;
          return copy;
        });
      }
      const tris = shaped.mesh.indices.length / 3;
      const verts = shaped.mesh.positions.length / 3;
      const paint = dropped ? `, ${dropped} painted weights reset to automatic` : "";
      let nextScene: SceneDoc = {
        ...scene,
        rigs,
        nodes: scene.nodes.map((item) => (item.id === node.id ? { ...item, shape: "custom", params: {}, mesh: shaped.mesh } : item)),
      };
      let shards = 0;
      if (args.op === "hammer" && typeof args.spray === "number" && args.spray >= 1) {
        const sprayed = addHammerSpray(nextScene, node, shaped.mesh, args.spray, typeof args.seed === "number" ? args.seed : 7, vec3(args.at, -40, 40) ?? undefined);
        if (sprayed) {
          nextScene = sprayed.scene;
          shards = sprayed.added;
        }
      }
      const debris = shards ? `, ${shards} shards sprayed` : "";
      return {
        scene: nextScene,
        note: `${node.name}: ${args.op} → ${tris.toLocaleString()} tris, ${verts.toLocaleString()} verts${paint}${debris}`,
      };
    }
    case "meshwick_cut": {
      const node = find(scene, args.id);
      if (!node) return { scene, note: "node not found", ok: false };
      const mesh = meshOf(node);
      if (!mesh) return { scene, note: "cut needs a lowpoly or character mesh", ok: false };
      const result = cutMesh(mesh, {
        axis: args.axis === "x" || args.axis === "y" || args.axis === "z" ? args.axis : undefined,
        offset: typeof args.offset === "number" ? args.offset : undefined,
        cap: args.cap !== false,
      });
      if ("error" in result) return { scene, note: result.error, ok: false };
      return replaceWithPieces(scene, node, result.pieces, "cut", args.dropRig === true, null);
    }
    case "meshwick_shatter": {
      const node = find(scene, args.id);
      if (!node) return { scene, note: "node not found", ok: false };
      const mesh = meshOf(node);
      if (!mesh) return { scene, note: "shatter needs a lowpoly or character mesh", ok: false };
      if (args.style !== undefined && !isShatterStyle(args.style)) {
        return { scene, note: "unknown shatter style; use radial, slab, or voronoi", ok: false };
      }
      const result = shatterMesh(mesh, {
        style: isShatterStyle(args.style) ? args.style : "radial",
        pieces: typeof args.pieces === "number" ? args.pieces : undefined,
        axis: args.axis === "x" || args.axis === "y" || args.axis === "z" ? args.axis : undefined,
        seed: typeof args.seed === "number" ? args.seed : undefined,
        cap: args.cap !== false,
      });
      if ("error" in result) return { scene, note: result.error, ok: false };
      const spread = typeof args.spread === "number" ? Math.min(4, Math.max(0, args.spread)) : 0;
      const spin = typeof args.spin === "number" ? Math.min(180, Math.max(0, args.spin)) : 0;
      const settle = args.settle === true;
      const tilt = typeof args.tilt === "number" ? Math.min(85, Math.max(0, args.tilt)) : 25;
      const scatter: Scatter | null =
        spread > 0 || spin > 0 || settle
          ? { origin: meshCentre(mesh), spread, spin, seed: typeof args.seed === "number" ? args.seed : 7, settle, tilt }
          : null;
      return replaceWithPieces(scene, node, result.pieces, "shatter", args.dropRig === true, scatter);
    }
    case "meshwick_animate": {
      const node = find(scene, args.id);
      if (!node) return { scene, note: "node not found", ok: false };
      if (!isAnimationProperty(args.property)) return { scene, note: "unknown animation property", ok: false };
      let animation = scene.animation;
      if (typeof args.duration === "number") {
        animation = { ...animation, duration: clamp(args.duration, 0.5, 60, animation.duration) };
      }
      const time = typeof args.time === "number" ? args.time : 0;
      const value = args.value === undefined ? undefined : (args.value as AnimationValue);
      animation = addKeyframe(animation, node, args.property, time, value);
      const track = animation.tracks.find((item) => item.nodeId === node.id && item.property === args.property);
      return {
        scene: { ...scene, animation },
        note: `keyed ${node.name} ${args.property} at ${time.toFixed(2)}s (${track?.keys.length ?? 0} keys)`,
      };
    }
    case "meshwick_set_transform": {
      const node = find(scene, args.id);
      if (!node) return { scene, note: "node not found", ok: false };
      return {
        scene: mapNode(scene, node.id, (current) => ({
          ...current,
          position: vec3(args.position, -40, 40) ?? current.position,
          rotation: vec3(args.rotation, -720, 720) ?? current.rotation,
          scale: vec3(args.scale, -30, 30) ?? current.scale,
        })),
        note: `moved ${node.name}`,
      };
    }
    case "meshwick_update_geometry": {
      const node = find(scene, args.id);
      if (!node) return { scene, note: "node not found", ok: false };
      if (node.kind !== "primitive") return { scene, note: node.kind + " geometry is not editable here", ok: false };
      const result = primitiveGeometry(node.shape as Primitive, node.params, args);
      if ("error" in result) return { scene, note: result.error, ok: false };
      const changed = Object.keys(args).filter((key) => !["id", "scene", "session"].includes(key));
      return {
        scene: mapNode(scene, node.id, (current) => ({ ...current, params: result.params })),
        note: "geometry " + node.name + " (" + changed.join(", ") + ")",
      };
    }
    case "meshwick_texture_lab": {
      const node = typeof args.id === "string" ? find(scene, args.id) : undefined;
      if (args.id !== undefined && !node) return { scene, note: "node not found", ok: false };
      const texture = typeof args.texture === "string" ? args.texture : node?.material.texture ?? "stone";
      if (!isTexture(texture)) return { scene, note: "unknown texture", ok: false };
      const patternArg = typeof args.pattern === "string" ? args.pattern : "";
      if (patternArg && !(LAB_PATTERNS as readonly string[]).includes(patternArg)) {
        return { scene, note: "pattern must be one of " + LAB_PATTERNS.join(", "), ok: false };
      }
      const result = buildTextureLab({
        texture,
        pattern: patternArg ? (patternArg as LabPattern) : undefined,
        size: clamp(args.size, 64, 512, 256),
        seed: typeof args.seed === "number" ? args.seed : 0,
        bump: typeof args.bump === "number" ? args.bump : 1,
        roughness: typeof args.roughness === "number" ? args.roughness : node?.material.roughness,
        metalness: typeof args.metalness === "number" ? args.metalness : node?.material.metalness,
        color: typeof args.color === "string" ? args.color : node?.material.color,
        accent: typeof args.accent === "string" ? args.accent : node?.material.accent,
      });
      let next = scene;
      let applied: string | undefined;
      const withAlbedo = node && args.apply === true;
      const withMaps = node && args.applyMaps === true;
      if (node && (withAlbedo || withMaps)) {
        if (withAlbedo && result.albedo.image.length > MAX_IMAGE_SOURCE) {
          return { scene, note: "lab albedo exceeds the material image limit; use a smaller size", ok: false };
        }
        if (
          withMaps &&
          (result.normal.image.length > MAX_IMAGE_SOURCE || result.metallicRoughness.image.length > MAX_IMAGE_SOURCE)
        ) {
          return { scene, note: "lab map exceeds the material image limit; use a smaller size", ok: false };
        }
        next = mapNode(scene, node.id, (current) => ({
          ...current,
          material: mergeMaterial(current.material, {
            ...(withAlbedo
              ? { image: result.albedo.image, imageName: `lab-${result.pattern}-albedo.png`, color: "#ffffff" }
              : {}),
            ...(withMaps
              ? {
                  normalImage: result.normal.image,
                  normalName: `lab-${result.pattern}-normal.png`,
                  normalScale: 1,
                  metallicRoughnessImage: result.metallicRoughness.image,
                  metallicRoughnessName: `lab-${result.pattern}-metallicRoughness.png`,
                }
              : {}),
          }),
        }));
        applied = node.id;
      }
      return { scene: next, note: JSON.stringify(applied ? { ...result, applied } : result) };
    }
    case "meshwick_texture_recipe": {
      const node = typeof args.id === "string" ? find(scene, args.id) : undefined;
      if (args.id !== undefined && !node) return { scene, note: "node not found", ok: false };
      const result = buildTextureRecipe({
        recipe: args.recipe,
        preset: typeof args.preset === "string" ? args.preset : undefined,
        size: clamp(args.size, 64, 512, 256),
        seed: typeof args.seed === "number" ? args.seed : 0,
        bump: typeof args.bump === "number" ? args.bump : 1,
        roughness: typeof args.roughness === "number" ? args.roughness : node?.material.roughness,
        metalness: typeof args.metalness === "number" ? args.metalness : node?.material.metalness,
      });
      if ("error" in result) return { scene, note: result.error, ok: false };
      let next = scene;
      let applied: string | undefined;
      const withAlbedo = node && args.apply === true;
      const withMaps = node && args.applyMaps === true;
      if (node && (withAlbedo || withMaps)) {
        if (withAlbedo && result.albedo.image.length > MAX_IMAGE_SOURCE) {
          return { scene, note: "recipe albedo exceeds the material image limit; use a smaller size", ok: false };
        }
        if (
          withMaps &&
          (result.normal.image.length > MAX_IMAGE_SOURCE || result.metallicRoughness.image.length > MAX_IMAGE_SOURCE)
        ) {
          return { scene, note: "recipe map exceeds the material image limit; use a smaller size", ok: false };
        }
        const slug = result.preset ?? "custom";
        next = mapNode(scene, node.id, (current) => ({
          ...current,
          material: mergeMaterial(current.material, {
            ...(withAlbedo
              ? { image: result.albedo.image, imageName: `recipe-${slug}-albedo.png`, color: "#ffffff" }
              : {}),
            ...(withMaps
              ? {
                  normalImage: result.normal.image,
                  normalName: `recipe-${slug}-normal.png`,
                  normalScale: 1,
                  metallicRoughnessImage: result.metallicRoughness.image,
                  metallicRoughnessName: `recipe-${slug}-metallicRoughness.png`,
                }
              : {}),
          }),
        }));
        applied = node.id;
      }
      return { scene: next, note: JSON.stringify(applied ? { ...result, applied } : result) };
    }
    case "meshwick_material_from_image": {
      const node = typeof args.id === "string" ? find(scene, args.id) : undefined;
      if (args.id !== undefined && !node) return { scene, note: "node not found", ok: false };
      if (typeof args.image !== "string" || !args.image.trim()) {
        return { scene, note: "meshwick_material_from_image needs a PNG data URL in image", ok: false };
      }
      const numberOr = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : undefined);
      const result = buildImageMaterial(args.image, {
        size: numberOr(args.size),
        seamless: args.seamless !== false,
        delight: numberOr(args.delight),
        normalStrength: numberOr(args.normalStrength),
        roughness: numberOr(args.roughness),
        roughContrast: numberOr(args.roughContrast),
        metalness: numberOr(args.metalness),
        brightness: numberOr(args.brightness),
        heightDetail: numberOr(args.heightDetail),
      });
      if ("error" in result) return { scene, note: result.error, ok: false };
      let next = scene;
      let applied: string | undefined;
      if (node && args.apply === true) {
        if (
          result.albedo.image.length > MAX_IMAGE_SOURCE ||
          result.normal.image.length > MAX_IMAGE_SOURCE ||
          result.metallicRoughness.image.length > MAX_IMAGE_SOURCE
        ) {
          return { scene, note: "image maps exceed the material image limit; use a smaller size", ok: false };
        }
        next = mapNode(scene, node.id, (current) => ({
          ...current,
          material: mergeMaterial(current.material, {
            image: result.albedo.image,
            imageName: "photo-albedo.png",
            color: "#ffffff",
            normalImage: result.normal.image,
            normalName: "photo-normal.png",
            normalScale: 1,
            metallicRoughnessImage: result.metallicRoughness.image,
            metallicRoughnessName: "photo-metallicRoughness.png",
          }),
        }));
        applied = node.id;
      }
      return { scene: next, note: JSON.stringify(applied ? { ...result, applied } : result) };
    }
    case "meshwick_set_profile": {
      const node = find(scene, args.id);
      if (args.id !== undefined && !node) return { scene, note: "node not found", ok: false };
      if (args.id === undefined && !Array.isArray(args.points)) return { scene, note: "pass points for a new profile", ok: false };
      const kind: "lathe" | "extrude" | null = node
        ? node.kind === "lathe" || node.kind === "extrude"
          ? node.kind
          : null
        : args.kind === "lathe" || args.kind === "extrude"
          ? args.kind
          : null;
      if (!kind) {
        return { scene, ok: false, note: node ? node.kind + " nodes have no editable profile" : "kind must be lathe or extrude" };
      }
      if (kind === "lathe" && (args.holes !== undefined || args.depth !== undefined || args.bevel !== undefined)) {
        return { scene, ok: false, note: "holes, depth, and bevel apply to extrude profiles" };
      }
      const requested = typeof args.preset === "string" ? args.preset : "";
      const presetValid = requested !== "" && (kind === "lathe" ? isLathe(requested) : isExtrude(requested));
      if (requested !== "" && !presetValid) return { scene, ok: false, note: "unknown " + kind + " preset" };
      const preset = presetValid ? requested : node ? node.shape : kind === "lathe" ? "vase" : "house";
      const start = node?.profile && !presetValid ? node.profile : baseProfile(kind, presetValid || !node ? preset : node.shape);
      const profile = sanitizeProfile(
        {
          points: args.points ?? start.points,
          holes: args.holes ?? start.holes,
          depth: args.depth ?? start.depth,
          bevel: args.bevel ?? start.bevel,
          segments: args.segments ?? start.segments,
        },
        kind,
      );
      if (!profile) return { scene, ok: false, note: "a profile needs 2-32 finite points and holes of 3-32 points each" };
      const counts = profile.points.length + " points" + (profile.holes?.length ? ", " + profile.holes.length + " hole" + (profile.holes.length === 1 ? "" : "s") : "");
      if (!node) {
        const created: SceneNode = {
          ...makeNode(kind, preset, preset, args, kind === "lathe" ? material({ roughness: 0.4 }) : material(), {}, [0, 0, 0]),
          profile,
        };
        return addNode(scene, created);
      }
      return {
        scene: mapNode(scene, node.id, (current) => ({ ...current, shape: presetValid ? preset : current.shape, profile })),
        note: `profile ${node.name} (${counts})`,
      };
    }
    case "meshwick_snap_face": {
      const node = find(scene, args.id);
      if (!node) return { scene, note: "node not found", ok: false };
      const gap = clamp(args.gap, -2, 2, 0);
      const align = args.align !== false;
      const source = orientedBox(node);
      if (args.target === undefined || args.target === "ground") {
        const bottom = source.center[1] - boxSupport(source, [0, 1, 0]);
        const delta = gap - bottom;
        if (Math.abs(delta) < 1e-4) return { scene, note: `${node.name} already sits at ground level` };
        return {
          scene: mapNode(scene, node.id, (current) => ({ ...current, position: [current.position[0], current.position[1] + delta, current.position[2]] })),
          note: `snapped ${node.name} to ground${gap ? ` with a ${gap} m gap` : ""}`,
        };
      }
      const targetNode = find(scene, args.target);
      if (!targetNode) return { scene, note: "target node not found", ok: false };
      if (targetNode.id === node.id) return { scene, note: "cannot snap a node to itself", ok: false };
      const requested = typeof args.face === "string" ? args.face : "";
      if (requested && !(BOX_FACES as readonly string[]).includes(requested)) {
        return { scene, note: "face must be left, right, front, back, top, or bottom", ok: false };
      }
      const target = orientedBox(targetNode);
      const options = BOX_FACES.map((face) => {
        const frame = boxFace(target, face);
        const offset: Vec3 = [
          source.center[0] - frame.point[0],
          source.center[1] - frame.point[1],
          source.center[2] - frame.point[2],
        ];
        const outside = dot3(offset, frame.normal) - boxSupport(source, frame.normal);
        return { face, frame, outside, delta: gap - outside };
      });
      const separated = options.filter((item) => item.outside > 1e-4);
      const chosen = requested
        ? options.find((item) => item.face === (requested as BoxFace))!
        : (separated.length ? separated : options).reduce((best, item) => (item.outside < best.outside ? item : best));
      const position: Vec3 = [node.position[0], node.position[1], node.position[2]];
      const moved: Vec3 = [
        source.center[0] + chosen.frame.normal[0] * chosen.delta,
        source.center[1] + chosen.frame.normal[1] * chosen.delta,
        source.center[2] + chosen.frame.normal[2] * chosen.delta,
      ];
      position[0] += moved[0] - source.center[0];
      position[1] += moved[1] - source.center[1];
      position[2] += moved[2] - source.center[2];
      if (align) {
        for (const axis of chosen.frame.across) {
          const shift = dot3(chosen.frame.point, axis) - dot3(moved, axis);
          position[0] += shift * axis[0];
          position[1] += shift * axis[1];
          position[2] += shift * axis[2];
          moved[0] += shift * axis[0];
          moved[1] += shift * axis[1];
          moved[2] += shift * axis[2];
        }
      }
      return {
        scene: mapNode(scene, node.id, (current) => ({
          ...current,
          position: position.map((value) => Math.min(40, Math.max(-40, value))) as Vec3,
        })),
        note: `snapped ${node.name} to ${targetNode.name} ${chosen.face}${gap ? ` (${gap} m gap)` : ""}`,
      };
    }
    case "meshwick_set_pivot": {
      const node = find(scene, args.id);
      if (!node) return { scene, note: "node not found", ok: false };
      const pivot = vec3(args.pivot, -40, 40);
      if (!pivot) return { scene, note: "pivot must be [x, y, z]", ok: false };
      return {
        scene: mapNode(scene, node.id, (current) => withPivot(current, pivot)),
        note: `pivot ${node.name} at ${pivot.map((n) => n.toFixed(2)).join(",")}`,
      };
    }
    case "meshwick_set_material": {
      const node = find(scene, args.id);
      if (!node) return { scene, note: "node not found", ok: false };
      const partial = args.material ?? args;
      if (node.kind === "model") {
        const slots = node.model?.materialSlots ?? [];
        if (!slots.length) return { scene, note: "imported model has no material slots", ok: false };
        const selector = args.slot;
        const index =
          typeof selector === "number"
            ? selector
            : typeof selector === "string" && /^\d+$/.test(selector)
              ? Number(selector)
              : -1;
        const picked =
          selector === undefined
            ? slots
            : slots.filter(
                (slot, slotIndex) => slot.id === String(selector) || slot.name === String(selector) || slotIndex === index,
              );
        if (!picked.length) return { scene, note: "material slot not found", ok: false };
        const materialSlots = slots.map((slot) =>
          picked.includes(slot)
            ? { ...slot, override: mergeMaterial(slot.override ?? material({ color: slot.color }), partial) }
            : slot,
        );
        return {
          scene: mapNode(scene, node.id, (current) => ({
            ...current,
            model: current.model ? { ...current.model, materialSlots } : current.model,
          })),
          note: `material ${node.name}${selector === undefined ? ` (${picked.length} slot${picked.length === 1 ? "" : "s"})` : ` slot ${picked[0].name}`}`,
        };
      }
      return {
        scene: mapNode(scene, node.id, (current) => ({ ...current, material: mergeMaterial(current.material, partial) })),
        note: `material ${node.name}`,
      };
    }
    case "meshwick_set_shading": {
      const node = find(scene, args.id);
      if (!node) return { scene, note: "node not found", ok: false };
      if (!(node.mesh || node.kind === "lowpoly")) {
        return { scene, note: "shading applies to lowpoly and character meshes; primitives and imported models keep their source shading", ok: false };
      }
      if (!isShading(args.shading)) return { scene, note: "shading must be flat, smooth, or creased", ok: false };
      const creaseAngle = args.creaseAngle === undefined ? undefined : clamp(args.creaseAngle, 1, 180, 40);
      return {
        scene: mapNode(scene, node.id, (current) => ({
          ...current,
          shading: args.shading as "flat" | "smooth" | "creased",
          ...(args.shading === "creased" ? { creaseAngle: creaseAngle ?? current.creaseAngle ?? 40 } : {}),
        })),
        note: `shading ${node.name} ${args.shading}${args.shading === "creased" ? ` at ${creaseAngle ?? node.creaseAngle ?? 40}°` : ""}`,
      };
    }
    case "meshwick_uv_project": {
      const node = find(scene, args.id);
      if (!node) return { scene, note: "node not found", ok: false };
      const mesh = meshOf(node);
      if (!mesh) return { scene, note: "UV projection needs a lowpoly or character mesh", ok: false };
      if (args.mode !== undefined && !isUvMode(args.mode)) {
        return { scene, note: "mode must be box, planar, cylindrical, spherical, or atlas", ok: false };
      }
      const result = projectUvs(mesh, {
        mode: isUvMode(args.mode) ? args.mode : undefined,
        axis: args.axis === "x" || args.axis === "y" || args.axis === "z" ? args.axis : undefined,
        density: typeof args.density === "number" ? args.density : undefined,
      });
      if ("error" in result) return { scene, note: result.error, ok: false };
      return {
        scene: mapNode(scene, node.id, (current) => ({
          ...current,
          shape: "custom",
          params: {},
          mesh: { ...mesh, uvs: result.uvs },
        })),
        note: `projected ${args.mode ?? "box"} UVs on ${node.name}: ${result.uvs.length / 2} corners${result.charts ? `, ${result.charts} charts` : ""}`,
      };
    }
    case "meshwick_set_shader": {
      if (typeof args.shader !== "string" || !isShader(args.shader)) return { scene, note: "unknown shader" };
      const patch = { shader: args.shader, ...(args.speed !== undefined ? { shaderSpeed: args.speed } : {}) };
      const node = find(scene, args.id);
      if (node?.kind === "model") {
        const slots = node.model?.materialSlots ?? [];
        if (!slots.length) return { scene, note: "imported model has no material slots", ok: false };
        const materialSlots = slots.map((slot) => ({
          ...slot,
          override: mergeMaterial(slot.override ?? material({ color: slot.color }), patch),
        }));
        return {
          scene: mapNode(scene, node.id, (current) => ({
            ...current,
            model: current.model ? { ...current.model, materialSlots } : current.model,
          })),
          note: `shader ${args.shader} on ${slots.length} material slot${slots.length === 1 ? "" : "s"} of ${node.name}`,
        };
      }
      if (!node) {
        return {
          scene: {
            ...scene,
            nodes: scene.nodes.map((item) => (item.kind === "model" ? item : { ...item, material: mergeMaterial(item.material, patch) })),
          },
          note: scene.nodes.length ? `shader ${args.shader} on ${scene.nodes.length}` : "no meshes to shade; add meshes first or pass id",
          ok: scene.nodes.length > 0,
        };
      }
      return {
        scene: mapNode(scene, node.id, (current) => ({ ...current, material: mergeMaterial(current.material, patch) })),
        note: `shader ${args.shader} on ${node.name}`,
      };
    }
    case "meshwick_camera": {
      const camera = aimCamera(scene, args);
      return {
        scene: { ...scene, camera },
        note: `camera d=${camera.distance.toFixed(2)} yaw=${camera.yaw.toFixed(0)} pitch=${camera.pitch.toFixed(0)}`,
      };
    }
    case "meshwick_rename": {
      const node = find(scene, args.id);
      if (!node) return { scene, note: "node not found", ok: false };
      return {
        scene: mapNode(scene, node.id, (current) => ({ ...current, name: cleanName(args.name, current.name) })),
        note: `renamed ${node.name}`,
      };
    }
    case "meshwick_delete": {
      const group = typeof args.group === "string" ? scene.groups.find((item) => item.id === args.group) : undefined;
      if (typeof args.group === "string" && !group) return { scene, note: "group not found", ok: false };
      const requested = new Set<string>();
      if (group) requested.add(group.id);
      if (typeof args.id === "string") requested.add(args.id);
      if (Array.isArray(args.ids)) for (const value of args.ids) if (typeof value === "string") requested.add(value);
      if (!requested.size) return { scene, note: "pass id, ids, or group", ok: false };
      const ids = nodeIdsForTargets(scene, requested);
      const targets = scene.nodes.filter((node) => ids.has(node.id));
      if (!targets.length) return { scene, note: "node or group not found", ok: false };
      const targetIds = new Set(targets.map((node) => node.id));
      const groups = pruneGroups(
        scene.groups.map((item) => ({ ...item, nodeIds: item.nodeIds.filter((nodeId) => !targetIds.has(nodeId)) })),
      );
      const nodes = scene.nodes.filter((node) => !targetIds.has(node.id));
      const live = new Set(nodes.map((node) => node.id));
      return {
        scene: {
          ...scene,
          nodes,
          groups,
          animation: pruneAnimation(scene.animation, [...live]),
          lods: normalizeLods(scene.lods, live),
          rigs: scene.rigs.filter((rig) => !targetIds.has(rig.nodeId)),
        },
        note: `deleted ${targets.length} mesh${targets.length === 1 ? "" : "es"}`,
      };
    }
    case "meshwick_group": {
      const raw = new Set<string>();
      if (typeof args.id === "string") raw.add(args.id);
      if (Array.isArray(args.ids)) for (const value of args.ids) if (typeof value === "string") raw.add(value);
      const nodeIds = new Set<string>();
      const groupIds = new Set<string>();
      for (const id of raw) {
        if (scene.nodes.some((node) => node.id === id)) nodeIds.add(id);
        else if (scene.groups.some((group) => group.id === id)) groupIds.add(id);
      }
      // Keep the outermost group when both an ancestor and descendant are selected.
      const selectedGroups = [...groupIds].filter(
        (id) => ![...groupIds].some((other) => other !== id && isGroupAncestor(scene.groups, other, id)),
      );
      for (const id of selectedGroups) {
        for (const nodeId of groupNodeIds(scene.groups, id)) nodeIds.delete(nodeId);
      }
      const totalNodes =
        nodeIds.size + selectedGroups.reduce((sum, id) => sum + groupNodeIds(scene.groups, id).length, 0);
      if (totalNodes < 2) return { scene, note: "group needs at least two existing nodes", ok: false };
      let parentId = typeof args.parent === "string" && args.parent ? args.parent : undefined;
      if (parentId) {
        const parent = scene.groups.find((item) => item.id === parentId);
        if (!parent) return { scene, note: "parent group not found", ok: false };
        if (selectedGroups.includes(parentId)) return { scene, note: "cannot nest a group under itself", ok: false };
        for (const id of selectedGroups) {
          if (isGroupAncestor(scene.groups, id, parentId)) {
            return { scene, note: "cannot nest a group inside its own child", ok: false };
          }
        }
      }
      if (!parentId && selectedGroups.length === 0 && nodeIds.size) {
        const containing = deepestGroupForNodes(scene.groups, [...nodeIds]);
        if (containing && groupNodeIds(scene.groups, containing.id).length > nodeIds.size) parentId = containing.id;
      }
      let id = gid();
      while (scene.groups.some((group) => group.id === id)) id = gid();
      const newDepth = parentId ? groupDepth(scene.groups, parentId) + 1 : 0;
      const height = selectedGroups.length
        ? selectedGroups.reduce((max, groupId) => Math.max(max, groupHeight(scene.groups, groupId)), 0)
        : -1;
      if (newDepth + 1 + height > MAX_GROUP_DEPTH) {
        return { scene, note: `group depth limit reached (${MAX_GROUP_DEPTH})`, ok: false };
      }
      const selected = new Set(selectedGroups);
      const next = scene.groups.map((group) => {
        if (selected.has(group.id)) return { ...group, parentId: id };
        if (group.nodeIds.some((nodeId) => nodeIds.has(nodeId))) {
          return { ...group, nodeIds: group.nodeIds.filter((nodeId) => !nodeIds.has(nodeId)) };
        }
        return group;
      });
      const group: SceneGroup = {
        id,
        name: cleanName(args.name, `Assembly ${scene.groups.length + 1}`),
        nodeIds: [...nodeIds],
        ...(parentId ? { parentId } : {}),
      };
      const groups = pruneGroups([...next, group]);
      if (groups.length > MAX_GROUPS) return { scene, note: `group cap reached (${MAX_GROUPS})`, ok: false };
      const parent = parentId ? scene.groups.find((item) => item.id === parentId) : undefined;
      return {
        scene: { ...scene, groups },
        note: `grouped ${totalNodes} meshes as ${group.name} (${group.id})${parent ? ` under ${parent.name}` : ""}`,
      };
    }
    case "meshwick_ungroup": {
      const groupId = typeof args.group === "string" ? args.group : typeof args.id === "string" ? args.id : "";
      const group = scene.groups.find((item) => item.id === groupId);
      if (!group) return { scene, note: "group not found", ok: false };
      const parent = group.parentId ? scene.groups.find((item) => item.id === group.parentId) : undefined;
      let groups = scene.groups.filter((item) => item.id !== group.id);
      groups = groups.map((item) => (item.parentId === group.id ? { ...item, parentId: group.parentId } : item));
      if (parent) {
        groups = groups.map((item) =>
          item.id === parent.id ? { ...item, nodeIds: [...new Set([...item.nodeIds, ...group.nodeIds])] } : item,
        );
      }
      groups = pruneGroups(groups);
      return {
        scene: { ...scene, groups },
        note: `ungrouped ${group.name}${parent ? ` into ${parent.name}` : ""}`,
      };
    }
    case "meshwick_rig": {
      const node = find(scene, args.id ?? args.node);
      if (!node) return { scene, note: "node not found", ok: false };
      const existing = scene.rigs.find((rig) => rig.nodeId === node.id);
      if (args.remove === true) {
        if (!existing) return { scene, note: "rig not found", ok: false };
        return {
          scene: { ...scene, rigs: scene.rigs.filter((rig) => rig.id !== existing.id) },
          note: `removed ${existing.name}; mesh unchanged`,
        };
      }
      if (!canRigNode(node)) {
        return { scene, note: "rigging needs a mesh node: multi-part kits and planes are excluded", ok: false };
      }
      if (!existing && scene.rigs.length >= MAX_RIGS) {
        return { scene, note: `rig cap reached (${MAX_RIGS})`, ok: false };
      }
      const template = isRigTemplate(args.template) ? args.template : null;
      if (args.template !== undefined && !template) {
        return { scene, note: "template must be humanoid or quadruped", ok: false };
      }
      const count = Math.round(clamp(args.bones, 2, MAX_RIG_BONES, 3));
      const next = template
        ? createTemplateRig(node, template, typeof args.name === "string" ? args.name : existing?.name)
        : createDefaultRig(node, count, typeof args.name === "string" ? args.name : existing?.name);
      const rigs = [...scene.rigs.filter((rig) => rig.nodeId !== node.id), next];
      return {
        scene: { ...scene, rigs },
        note: `rigged ${node.name} with ${next.bones.length} bones${template ? ` (${template} template)` : ""} (${next.id})`,
      };
    }
    case "meshwick_pose_preset": {
      const rig = scene.rigs.find(
        (item) => item.id === args.rig || (typeof args.id === "string" && item.nodeId === args.id),
      );
      if (!rig) return { scene, note: "rig not found; pass rig or node id", ok: false };
      if (!isPosePreset(args.preset)) {
        return { scene, note: "preset must be idle, walk, run, or wave", ok: false };
      }
      const { rig: next, matched } = applyPosePreset(rig, args.preset);
      if (!matched) return { scene, note: "preset needs a humanoid or quadruped rig", ok: false };
      return {
        scene: { ...scene, rigs: scene.rigs.map((item) => (item.id === rig.id ? next : item)) },
        note: `applied ${args.preset} pose to ${matched} ${rig.name} bones; pose keys cleared`,
      };
    }
    case "meshwick_pose": {
      const rig = scene.rigs.find(
        (item) => item.id === args.rig || (typeof args.id === "string" && item.nodeId === args.id),
      );
      if (!rig) return { scene, note: "rig not found; pass rig or node id", ok: false };
      const boneQuery = args.bone;
      const bone = typeof boneQuery === "number"
        ? rig.bones[Math.round(boneQuery)]
        : rig.bones.find(
            (item) => item.id === boneQuery || item.name.toLowerCase() === String(boneQuery ?? "").toLowerCase(),
          );
      if (!bone) return { scene, note: "bone not found; pass id, name, or zero-based index", ok: false };
      const rotation = vec3(args.rotation, -720, 720);
      if (!rotation) return { scene, note: "pass a rotation vector [x,y,z] in degrees", ok: false };
      if (typeof args.time === "number" && Number.isFinite(args.time)) {
        const time = clamp(args.time, 0, scene.animation.duration, 0);
        const next = updateRigPose(rig, time, bone.id, rotation);
        return {
          scene: { ...scene, rigs: scene.rigs.map((item) => (item.id === rig.id ? next : item)) },
          note: `posed ${bone.name} at ${time.toFixed(2)}s (${next.keys.length} keys)`,
        };
      }
      const bones = rig.bones.map((item) => (item.id === bone.id ? { ...item, rotation } : item)) as RigBone[];
      return {
        scene: { ...scene, rigs: scene.rigs.map((item) => (item.id === rig.id ? { ...item, bones } : item)) },
        note: `set ${bone.name} rest rotation`,
      };
    }
    case "meshwick_create_lod": {
      const expected = Array.isArray(args.ids) ? args.ids : [];
      const ids = [...new Set(expected.filter((id): id is string => typeof id === "string"))];
      if (ids.length < 2) return { scene, note: "LOD needs at least two node ids", ok: false };
      if (ids.length > MAX_LOD_LEVELS) return { scene, note: `LOD level cap reached (${MAX_LOD_LEVELS})`, ok: false };
      if (scene.lods.length >= MAX_LODS) return { scene, note: `LOD set cap reached (${MAX_LODS})`, ok: false };
      const nodes = ids.map((id) => scene.nodes.find((node) => node.id === id));
      if (nodes.some((node) => !node)) return { scene, note: "node not found", ok: false };
      if (nodes.some((node) => scene.lods.some((lod) => lod.levels.some((level) => level.nodeId === node!.id)))) {
        return { scene, note: "a node already belongs to an LOD set", ok: false };
      }
      const size = boundsSize(nodes[0]!);
      const spread = Math.min(8, Math.max(3, Math.max(...size) * 3));
      const suppliedDistances = Array.isArray(args.distances) ? args.distances : [];
      const suppliedNames = Array.isArray(args.levelNames) ? args.levelNames : [];
      let previous = 0;
      const levels: SceneLodLevel[] = ids.map((id, index) => {
        const distance = index === 0
          ? 0
          : clamp(suppliedDistances[index], previous + 0.1, 40, previous + spread);
        previous = distance;
        return {
          nodeId: id,
          name: cleanName(suppliedNames[index], LOD_LEVEL_NAMES[index] ?? `LOD ${index}`),
          distance: Math.round(distance * 10) / 10,
        };
      });
      let id = lid();
      while (scene.lods.some((lod) => lod.id === id)) id = lid();
      const lod: SceneLod = {
        id,
        name: cleanName(args.name, `${nodes[0]!.name} LOD`),
        levels,
      };
      return {
        scene: { ...scene, lods: [...scene.lods, lod] },
        note: `created ${lod.name} (${lod.id}) with ${levels.length} levels`,
      };
    }
    case "meshwick_auto_lod": {
      const node = find(scene, args.id);
      if (!node) return { scene, note: "node not found", ok: false };
      if (scene.lods.length >= MAX_LODS) return { scene, note: `LOD set cap reached (${MAX_LODS})`, ok: false };
      if (scene.lods.some((lod) => lod.levels.some((level) => level.nodeId === node.id))) {
        return { scene, note: "this node already belongs to an LOD set", ok: false };
      }
      if (scene.rigs.some((rig) => rig.nodeId === node.id)) {
        return { scene, note: "auto LOD needs an unrigged mesh; decimation drops painted weights", ok: false };
      }
      const mesh = meshOf(node);
      if (!mesh) return { scene, note: "auto LOD needs a lowpoly or custom mesh", ok: false };
      const sourceTris = mesh.indices.length / 3;
      const levels = Math.round(clamp(args.levels, 2, MAX_LOD_LEVELS, 3));
      const suppliedRatios = Array.isArray(args.ratios) ? args.ratios : [];
      const suppliedDistances = Array.isArray(args.distances) ? args.distances : [];
      const suppliedNames = Array.isArray(args.levelNames) ? args.levelNames : [];
      const fallbackRatios = [0.5, 0.25, 0.12, 0.06, 0.03];
      const generated: SceneNode[] = [];
      let previousTris = sourceTris;
      for (let index = 1; index < levels; index += 1) {
        const requested = suppliedRatios[index - 1];
        const ratio = clamp(
          typeof requested === "number" && Number.isFinite(requested) ? requested : fallbackRatios[index - 1] ?? 0.03,
          0.02,
          0.98,
          0.5,
        );
        const reduced = decimateMesh(mesh, { ratio });
        if ("error" in reduced) return { scene, note: `level ${index}: ${reduced.error}`, ok: false };
        const tris = reduced.mesh.indices.length / 3;
        if (tris <= 0 || tris >= previousTris) {
          return { scene, note: `level ${index}: decimation did not reduce ${previousTris.toLocaleString()} tris; lower the level count or adjust ratios`, ok: false };
        }
        previousTris = tris;
        let id = nid();
        while (scene.nodes.some((item) => item.id === id) || generated.some((item) => item.id === id)) id = nid();
        const fallbackName = `${node.name} ${LOD_LEVEL_NAMES[index] ?? `LOD ${index}`}`;
        generated.push({
          id,
          name: cleanName(suppliedNames[index], fallbackName),
          kind: "lowpoly",
          shape: "custom",
          params: {},
          position: [...node.position] as Vec3,
          rotation: [...node.rotation] as Vec3,
          scale: [...node.scale] as Vec3,
          pivot: [...node.pivot] as Vec3,
          material: { ...node.material },
          visible: node.visible,
          mesh: reduced.mesh,
        });
      }
      const size = boundsSize(node);
      const spread = Math.min(8, Math.max(3, Math.max(...size) * 3));
      const ids = [node.id, ...generated.map((item) => item.id)];
      let previousDistance = 0;
      const lodLevels: SceneLodLevel[] = ids.map((id, index) => {
        const supplied = suppliedDistances[index];
        const distance =
          index === 0
            ? 0
            : clamp(
                typeof supplied === "number" && Number.isFinite(supplied) ? supplied : previousDistance + spread,
                previousDistance + 0.1,
                40,
                previousDistance + spread,
              );
        previousDistance = distance;
        return {
          nodeId: id,
          name: cleanName(
            suppliedNames[index],
            index === 0 ? LOD_LEVEL_NAMES[0] : generated[index - 1]?.name ?? `LOD ${index}`,
          ),
          distance: Math.round(distance * 10) / 10,
        };
      });
      let lodId = lid();
      while (scene.lods.some((lod) => lod.id === lodId)) lodId = lid();
      const live = new Set([...scene.nodes, ...generated].map((item) => item.id));
      const groups = scene.groups.map((group) =>
        group.nodeIds.includes(node.id) ? { ...group, nodeIds: [...group.nodeIds, ...generated.map((item) => item.id)] } : group,
      );
      const lod: SceneLod = { id: lodId, name: cleanName(args.name, `${node.name} LOD`), levels: lodLevels };
      const counts = [sourceTris, ...generated.map((item) => item.mesh!.indices.length / 3)];
      return {
        scene: { ...scene, nodes: [...scene.nodes, ...generated], groups, lods: normalizeLods([...scene.lods, lod], live) },
        note: `auto LOD ${lod.name} (${lod.id}): ${counts.map((count) => count.toLocaleString()).join(" → ")} tris`,
      };
    }
    case "meshwick_update_lod": {
      const lod = scene.lods.find((item) => item.id === args.id);
      if (!lod) return { scene, note: "LOD set not found", ok: false };
      const rawLevels = Array.isArray(args.levels) ? args.levels : [];
      const patches = new Map<string, Record<string, unknown>>();
      for (const item of rawLevels) {
        if (!item || typeof item !== "object") continue;
        const raw = item as Record<string, unknown>;
        if (typeof raw.nodeId === "string") patches.set(raw.nodeId, raw);
      }
      const levels = lod.levels.map((level) => {
        const patch = patches.get(level.nodeId);
        return {
          nodeId: level.nodeId,
          name: cleanName(patch?.name, level.name),
          distance: typeof patch?.distance === "number" && Number.isFinite(patch.distance)
            ? Math.min(40, Math.max(0, patch.distance))
            : level.distance,
        };
      });
      const named = cleanName(args.name, lod.name);
      const live = new Set(scene.nodes.map((node) => node.id));
      const lods = normalizeLods(scene.lods.map((item) => (item.id === lod.id ? { ...item, name: named, levels } : item)), live);
      const updated = lods.find((item) => item.id === lod.id);
      if (!updated) return { scene, note: "LOD needs at least two live levels", ok: false };
      return { scene: { ...scene, lods }, note: `updated ${updated.name}` };
    }
    case "meshwick_delete_lod": {
      const lod = scene.lods.find((item) => item.id === args.id);
      if (!lod) return { scene, note: "LOD set not found", ok: false };
      return {
        scene: { ...scene, lods: scene.lods.filter((item) => item.id !== lod.id) },
        note: `unlinked ${lod.name}; its meshes are unchanged`,
      };
    }
    case "meshwick_transform_nodes": {
      const group = typeof args.group === "string" ? scene.groups.find((item) => item.id === args.group) : undefined;
      if (typeof args.group === "string" && !group) return { scene, note: "group not found", ok: false };
      const requested = new Set<string>();
      if (group) requested.add(group.id);
      if (typeof args.id === "string") requested.add(args.id);
      if (Array.isArray(args.ids)) for (const value of args.ids) if (typeof value === "string") requested.add(value);
      const ids = nodeIdsForTargets(scene, requested);
      const targets = scene.nodes.filter((node) => ids.has(node.id));
      if (!targets.length) return { scene, note: "node or group not found", ok: false };
      const offset = vec3(args.offset, -40, 40) ?? [0, 0, 0];
      const rotateY = clamp(args.rotateY, -360, 360, 0);
      const scaleBy = clamp(args.scaleBy, 0.05, 20, 1);
      if (offset.every((n) => n === 0) && rotateY === 0 && scaleBy === 1) {
        return { scene, note: "nothing to transform; pass offset, rotateY, or scaleBy", ok: false };
      }
      const pivot =
        vec3(args.pivot, -40, 40) ??
        ([
          targets.reduce((sum, node) => sum + node.position[0], 0) / targets.length,
          targets.reduce((sum, node) => sum + node.position[1], 0) / targets.length,
          targets.reduce((sum, node) => sum + node.position[2], 0) / targets.length,
        ] as Vec3);
      const rad = (rotateY * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      const targetIds = new Set(targets.map((node) => node.id));
      const next = scene.nodes.map((node) => {
        if (!targetIds.has(node.id)) return node;
        let [x, y, z] = node.position;
        if (scaleBy !== 1) {
          x = pivot[0] + (x - pivot[0]) * scaleBy;
          y = pivot[1] + (y - pivot[1]) * scaleBy;
          z = pivot[2] + (z - pivot[2]) * scaleBy;
        }
        if (rotateY !== 0) {
          const dx = x - pivot[0];
          const dz = z - pivot[2];
          x = pivot[0] + dx * cos - dz * sin;
          z = pivot[2] + dx * sin + dz * cos;
        }
        x = Math.min(40, Math.max(-40, x + offset[0]));
        y = Math.min(40, Math.max(-40, y + offset[1]));
        z = Math.min(40, Math.max(-40, z + offset[2]));
        return {
          ...node,
          position: [x, y, z] as Vec3,
          rotation: [
            node.rotation[0],
            Math.min(720, Math.max(-720, node.rotation[1] + rotateY)),
            node.rotation[2],
          ] as Vec3,
          scale: [
            Math.min(30, Math.max(-30, node.scale[0] * scaleBy)),
            Math.min(30, Math.max(-30, node.scale[1] * scaleBy)),
            Math.min(30, Math.max(-30, node.scale[2] * scaleBy)),
          ] as Vec3,
        };
      });
      return {
        scene: { ...scene, nodes: next },
        note: `transformed ${targets.length} mesh${targets.length === 1 ? "" : "es"}${group ? ` in ${group.name}` : ""}`,
      };
    }
    case "meshwick_duplicate": {
      const node = find(scene, args.id);
      if (!node) return { scene, note: "node not found", ok: false };
      const offset = vec3(args.offset, -20, 20) ?? [0.8, 0, 0.45];
      const copy: SceneNode = {
        ...structuredClone(node),
        id: nid(),
        name: `${node.name} copy`.slice(0, 48),
        position: [node.position[0] + offset[0], node.position[1] + offset[1], node.position[2] + offset[2]],
      };
      return addNode(scene, copy);
    }
    case "meshwick_add_light": {
      if (scene.lights.length >= 8) return { scene, note: "light cap reached", ok: false };
      const light = {
        id: nid(),
        color: typeof args.color === "string" ? args.color : "#ffb15a",
        intensity: typeof args.intensity === "number" ? args.intensity : 6,
        position: vec3(args.position, -40, 40) ?? [0, 1.4, 0],
        distance: typeof args.distance === "number" ? args.distance : 8,
      };
      const next = sanitizeScene({ ...scene, lights: [...scene.lights, light] });
      return { scene: next, note: "light added" };
    }
    case "meshwick_recipe": {
      if (typeof args.recipe !== "string" || !isRecipe(args.recipe)) return { scene, note: "unknown recipe", ok: false };
      const built = buildRecipe(args.recipe);
      const origin = vec3(args.origin, -40, 40) ?? [0, 0, 0];
      const stamped = built.nodes.map((item) => ({
        ...item,
        id: nid(),
        position: [item.position[0] + origin[0], item.position[1] + origin[1], item.position[2] + origin[2]] as Vec3,
      }));
      const lights = built.lights.map((light) => ({
        ...light,
        id: nid(),
        position: [light.position[0] + origin[0], light.position[1] + origin[1], light.position[2] + origin[2]] as Vec3,
      }));
      const cleared = args.replace === true
        ? { ...scene, nodes: [], lights: [], groups: [], animation: defaultAnimation(), lods: [], rigs: [] }
        : scene;
      const env = typeof args.environment === "string" && isEnvironment(args.environment) ? args.environment : built.environment;
      return {
        scene: sanitizeScene({
          ...cleared,
          name: built.name,
          environment: env,
          nodes: [...cleared.nodes, ...stamped],
          lights: [...cleared.lights, ...lights],
        }),
        note: `recipe ${built.name}`,
      };
    }
    case "meshwick_compose": {
      if (depth > 0) return { scene, note: "nested compose ignored", ok: false };
      const ops = Array.isArray(args.operations) ? args.operations.slice(0, 24) : [];
      if (!ops.length) return { scene, note: "no operations; scene unchanged", ok: false };

      // Compose is a transaction: build from a replacement copy, but keep the
      // caller's scene untouched until every step succeeds. A failed step must
      // not leak a partial build into the session.
      const next = args.replace === true ? { ...scene, nodes: [], lights: [], groups: [], animation: defaultAnimation(), lods: [], rigs: [] } : scene;
      const notes: string[] = [];
      const steps: ComposeStep[] = [];
      let current = next;

      for (let index = 0; index < ops.length; index += 1) {
        const call: ToolCall | null = coerceCall(ops[index]);
        if (!call) {
          return { scene, note: `compose rolled back at step ${index + 1}/${ops.length}: invalid operation`, ok: false };
        }
        if (call.tool === "meshwick_compose") {
          return { scene, note: `compose rolled back at step ${index + 1}/${ops.length}: nested compose is not allowed`, ok: false };
        }
        const before = new Set(current.nodes.map((node) => node.id));
        const result = applyTool(current, call.tool, call.arguments, depth + 1);
        const created = result.scene.nodes.filter((node) => !before.has(node.id)).map((node) => node.id);
        if (result.ok === false) {
          return {
            scene,
            note: `compose rolled back at step ${index + 1}/${ops.length}: ${result.note}`,
            ok: false,
          };
        }
        current = result.scene;
        notes.push(result.note);
        steps.push({ tool: call.tool, note: result.note, created });
      }

      if (typeof args.name === "string" && args.name.trim()) {
        current = { ...current, name: cleanName(args.name, current.name) };
      }
      const summary = notes.filter(Boolean).slice(0, 8).join("; ");
      return { scene: current, note: summary || `composed ${ops.length}`, ok: true, steps };
    }
    case "meshwick_screenshot":
    case "meshwick_turntable":
      return { scene, note: `${tool} must be its own call, not inside compose`, ok: false };
    case "meshwick_repeat": {
      const node = find(scene, args.id);
      if (!node) return { scene, note: "node not found", ok: false };
      if (node.kind === "model") return { scene, note: "repeat is not available for imported models; use meshwick_duplicate instead", ok: false };
      const mode = args.mode === "grid" || args.mode === "ring" ? args.mode : "line";
      const requested = Math.round(clamp(args.count, 1, 24, 3));
      const room = NODE_CAP - scene.nodes.length;
      const count = Math.min(requested, room);
      if (count < 1) return { scene, note: "node cap reached (72)", ok: false };
      const size = boundsSize(node);
      const spacing = clamp(args.spacing, 0.1, 12, Math.max(size[0], size[2]) + 0.3);
      const axis = args.axis === "z" ? 2 : 0;
      const columns = Math.round(clamp(args.columns, 1, 12, Math.max(1, Math.ceil(Math.sqrt(count + 1)))));
      const radius = clamp(args.radius, 0.2, 20, Math.max(1.2, Math.max(size[0], size[2]) * 1.5));
      const faceCenter = args.faceCenter !== false;
      let next = scene;
      let added = 0;
      for (let i = 1; i <= count; i += 1) {
        if (next.nodes.length >= NODE_CAP) break;
        const position: Vec3 = [...node.position];
        let yawNow = node.rotation[1];
        if (mode === "line") {
          position[axis] += spacing * i;
        } else if (mode === "grid") {
          const col = i % columns;
          const row = Math.floor(i / columns);
          position[0] += col * spacing;
          position[2] += row * spacing;
        } else {
          const angle = (i / count) * Math.PI * 2;
          position[0] += Math.sin(angle) * radius;
          position[2] += Math.cos(angle) * radius;
          if (faceCenter) yawNow += (angle * 180) / Math.PI + 180;
        }
        next = {
          ...next,
          nodes: [
            ...next.nodes,
            {
              ...node,
              id: nid(),
              name: `${node.name} ${i + 1}`.slice(0, 48),
              position,
              rotation: [node.rotation[0], yawNow, node.rotation[2]],
            },
          ],
        };
        added += 1;
      }
      const capped = added < requested ? ` (node cap ${NODE_CAP})` : "";
      return { scene: next, note: `repeated ${node.name} ${added}× ${mode}${capped}` };
    }
    case "meshwick_ground": {
      const targetY = clamp(args.y, -20, 20, 0);
      const requested = new Set<string>();
      if (typeof args.group === "string") {
        const group = scene.groups.find((item) => item.id === args.group);
        if (!group) return { scene, note: "group not found", ok: false };
        requested.add(group.id);
      }
      if (Array.isArray(args.ids)) {
        for (const value of args.ids) if (typeof value === "string") requested.add(value);
      }
      if (typeof args.id === "string") requested.add(args.id);
      const ids = nodeIdsForTargets(scene, requested);
      if (requested.size && !ids.size) return { scene, note: "node or group not found", ok: false };
      const targets = scene.nodes.filter((node) => (ids.size ? ids.has(node.id) : node.visible));
      if (!targets.length) return { scene, note: ids.size ? "node not found" : "no visible nodes to ground", ok: false };
      const targetIds = new Set(targets.map((node) => node.id));
      const next: SceneDoc = {
        ...scene,
        nodes: scene.nodes.map((node) => {
          if (!targetIds.has(node.id)) return node;
          const box = nodeWorldBox(node);
          return { ...node, position: [node.position[0], node.position[1] + targetY - box.min[1], node.position[2]] };
        }),
      };
      return { scene: next, note: `grounded ${targets.length} mesh${targets.length === 1 ? "" : "es"} at y=${targetY}` };
    }
    case "meshwick_assembly_qa": {
      const tolerance = clamp(args.tolerance, 0.001, 0.5, 0.01);
      const requested = new Set<string>();
      if (typeof args.group === "string") {
        const group = scene.groups.find((item) => item.id === args.group);
        if (!group) return { scene, note: "group not found", ok: false };
        requested.add(group.id);
      }
      if (Array.isArray(args.ids)) {
        for (const value of args.ids) if (typeof value === "string") requested.add(value);
      }
      if (typeof args.id === "string") requested.add(args.id);
      const ids = nodeIdsForTargets(scene, requested);
      if (requested.size && !ids.size) return { scene, note: "node or group not found", ok: false };
      const nodes = scene.nodes.filter((node) => {
        if (requested.size ? !ids.has(node.id) : !node.visible) return false;
        return !isLodAlternate(scene, node);
      });
      if (!nodes.length) return { scene, note: "no visible nodes to check", ok: false };
      const report = assemblyReport(nodes, tolerance);
      return { scene, note: JSON.stringify({ ...report, summary: assemblySummary(report) }) };
    }
    case "meshwick_budget": {
      const group = typeof args.group === "string" ? scene.groups.find((item) => item.id === args.group) : undefined;
      if (typeof args.group === "string" && !group) return { scene, note: "group not found", ok: false };
      const only = group
        ? scene.nodes.filter((node) => nodeIdsForTargets(scene, [group.id]).has(node.id))
        : typeof args.id === "string"
          ? scene.nodes.filter((node) => node.id === args.id)
          : scene.nodes;
      if (typeof args.id === "string" && !group && only.length === 0) return { scene, note: "node not found", ok: false };
      const maxTris = typeof args.maxTriangles === "number" && Number.isFinite(args.maxTriangles) ? args.maxTriangles : only.length > 1 ? 8000 : 2000;
      const lines: string[] = [];
      let tris = 0;
      let shaders = 0;
      let minX = Infinity;
      let minY = Infinity;
      let minZ = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      let maxZ = -Infinity;
      for (const node of only) {
        const count = estimateTris(node);
        tris += count;
        if (node.material.shader !== "lit") shaders += 1;
        const size = boundsSize(node);
        const box = nodeWorldBox(node);
        minX = Math.min(minX, box.min[0]);
        minY = Math.min(minY, box.min[1]);
        minZ = Math.min(minZ, box.min[2]);
        maxX = Math.max(maxX, box.max[0]);
        maxY = Math.max(maxY, box.max[1]);
        maxZ = Math.max(maxZ, box.max[2]);
        lines.push(
          `- ${node.name} ${node.kind}:${node.shape} tris≈${count} size ${size.map((n) => n.toFixed(2)).join("×")}m shader=${node.material.shader}`,
        );
      }
      const width = Number.isFinite(minX) ? maxX - minX : 0;
      const height = Number.isFinite(minY) ? maxY - minY : 0;
      const depth = Number.isFinite(minZ) ? maxZ - minZ : 0;
      const warnings: string[] = [];
      if (tris > maxTris) warnings.push(`over triangle budget (${tris} > ${maxTris})`);
      if (shaders) warnings.push(`${shaders} game shader${shaders === 1 ? "" : "s"} will export as base color`);
      if (!only.length) warnings.push("empty scene");
      const head = `${only.length} mesh${only.length === 1 ? "" : "es"}, ≈${tris} tris, bounds ${width.toFixed(2)}×${height.toFixed(2)}×${depth.toFixed(2)}m. ${warnings.length ? warnings.join(". ") + "." : "Within budget."}`;
      return { scene, note: [head, ...lines].join("\n") };
    }
    default:
      return { scene, note: `unknown tool ${tool}`, ok: false };
  }
}
