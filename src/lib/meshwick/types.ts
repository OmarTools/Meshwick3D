import { isLowpoly, sanitizeMesh, lowpolyTris, type PolyMesh } from "./lowpoly";
import { isShader, type ShaderId } from "./shaders";
import { nodeWorldBox } from "./bounds";

export const PRIMITIVES = [
  "box",
  "sphere",
  "cylinder",
  "cone",
  "torus",
  "plane",
  "capsule",
  "icosa",
  "ring",
  "dodeca",
] as const;
export type Primitive = (typeof PRIMITIVES)[number];

export const KITS = [
  "tree",
  "rock",
  "crate",
  "barrel",
  "lantern",
  "well",
  "fence",
  "stairs",
  "arch",
  "column",
  "chest",
  "campfire",
  "pot",
  "cart",
  "tent",
  "shield",
  "anvil",
  "sword",
  "mushroom",
  "tower",
] as const;
export type KitId = (typeof KITS)[number];

export const LATHES = ["vase", "bowl", "bottle", "urn", "chalice"] as const;
export type LatheId = (typeof LATHES)[number];

export const EXTRUDES = ["house", "wall", "star", "gem", "plaque", "wedge"] as const;
export type ExtrudeId = (typeof EXTRUDES)[number];

/** One sketch point. Lathe profiles use [radius, height]; extruded outlines use [x, y]. */
export type ProfilePoint = [number, number];

/** A drawn profile that overrides a lathe or extrude preset's own outline. */
export type SceneProfile = {
  points: ProfilePoint[];
  /** Closed cut-outs in an extruded outline. */
  holes?: ProfilePoint[][];
  /** Extrusion depth in meters. */
  depth?: number;
  /** Bevel size in meters; 0 turns it off. */
  bevel?: number;
  /** Radial segments for a lathe, curve segments for an extrude. */
  segments?: number;
};

export const PROFILE_POINTS_MIN = 2;
export const PROFILE_POINTS_MAX = 32;
export const PROFILE_HOLES_MAX = 4;
export const PROFILE_SPAN = 12;
export const PROFILE_DEPTH_MIN = 0.02;
export const PROFILE_DEPTH_MAX = 24;
export const PROFILE_BEVEL_MAX = 1;
export const PROFILE_SEGMENTS_MIN = 3;
export const PROFILE_SEGMENTS_MAX = 96;

export const TEXTURES = [
  "none",
  "wood",
  "planks",
  "stone",
  "brick",
  "metal",
  "rust",
  "cloth",
  "clay",
  "hex",
  "sand",
  "moss",
  "lava",
  "stripes",
  "carbon_fiber",
  "brushed_metal",
  "scifi_plating",
  "weathered_metal",
  "circuit",
] as const;
export type TextureKind = (typeof TEXTURES)[number];

export const ENVIRONMENTS = ["studio", "dusk", "noon", "night"] as const;
export type EnvironmentId = (typeof ENVIRONMENTS)[number];

export const RECIPES = [
  "desert_camp",
  "temple_gate",
  "reliquary",
  "potion_shelf",
  "dockyard",
  "shrine",
  "armory",
  "watchtower",
] as const;
export type RecipeId = (typeof RECIPES)[number];

export type Vec3 = [number, number, number];

export type CameraDoc = {
  target: Vec3;
  distance: number;
  yaw: number;
  pitch: number;
};

export function defaultCamera(): CameraDoc {
  return { target: [0, 0.6, 0], distance: 8.4, yaw: 42, pitch: 28 };
}

export function sanitizeCamera(value: unknown): CameraDoc {
  const base = defaultCamera();
  if (!value || typeof value !== "object") return base;
  const raw = value as Partial<CameraDoc>;
  return {
    target: vec3(raw.target, -40, 40) ?? base.target,
    distance: clamp(raw.distance, 1.2, 28, base.distance),
    yaw: clamp(raw.yaw, -720, 720, base.yaw),
    pitch: clamp(raw.pitch, 4, 88, base.pitch),
  };
}

export const MAX_IMAGE_SOURCE = 2_800_000;

export type MaterialSpec = {
  color: string;
  accent: string;
  metalness: number;
  roughness: number;
  emissive: string;
  emissiveIntensity: number;
  opacity: number;
  wireframe: boolean;
  texture: TextureKind;
  textureScale: number;
  shader: ShaderId;
  shaderSpeed: number;
  /** Optional albedo image as a data URL. Empty means the procedural texture is used. */
  image: string;
  imageName: string;
  /** Optional tangent-space normal map as a data URL. */
  normalImage: string;
  normalName: string;
  /** Normal-map strength passed to the renderer and glTF normalTexture scale. */
  normalScale: number;
  /** Packed metallic-roughness map: roughness in G, metalness in B, as a data URL. */
  metallicRoughnessImage: string;
  metallicRoughnessName: string;
  /** Image repeat across the model UVs. */
  uvScale: [number, number];
  uvOffset: [number, number];
  /** Image rotation in degrees around the UV centre. */
  uvRotation: number;
};

export type ModelFormat = "glb" | "obj";

export const MAX_MODEL_SLOTS = 24;

/** One imported material. A missing override keeps the original glTF/OBJ material. */
export type ModelMaterialSlot = {
  id: string;
  name: string;
  /** Original imported color, also used as the starting value for an override. */
  color: string;
  /** Optional Meshwick material override for this imported material. */
  override?: MaterialSpec;
};

export type ImportedModel = {
  name: string;
  format: ModelFormat;
  /** A data URL, embedded so saved projects remain portable without a separate asset server. */
  source: string;
  /** Original local bounds in meters, after the import is normalised to a base-centred origin. */
  size: Vec3;
  triangles: number;
  /** Original material slots collected in deterministic traversal order. */
  materialSlots: ModelMaterialSlot[];
};

export const SHADING_MODES = ["flat", "smooth", "creased"] as const;
export type ShadingMode = (typeof SHADING_MODES)[number];

export function isShading(value: unknown): value is ShadingMode {
  return typeof value === "string" && (SHADING_MODES as readonly string[]).includes(value);
}

export type NodeKind = "primitive" | "kit" | "lathe" | "extrude" | "lowpoly" | "model";

export type SceneNode = {
  id: string;
  name: string;
  kind: NodeKind;
  shape: string;
  params: Record<string, number>;
  /** Optional hand-drawn profile overriding a lathe or extrude preset. */
  profile?: SceneProfile;
  position: Vec3;
  rotation: Vec3;
  scale: Vec3;
  /** Local-space point that rotation and scaling happen around. */
  pivot: Vec3;
  material: MaterialSpec;
  visible: boolean;
  /** Lowpoly shading mode. Omitted means flat. */
  shading?: ShadingMode;
  /** Crease threshold in degrees when shading is creased. */
  creaseAngle?: number;
  mesh?: PolyMesh;
  model?: ImportedModel;
};

export type SceneLight = {
  id: string;
  color: string;
  intensity: number;
  position: Vec3;
  distance: number;
};

/** Logical assembly. Members keep their own absolute transforms. */
export type SceneGroup = {
  id: string;
  name: string;
  /** Direct member nodes. Descendant groups keep their own members. */
  nodeIds: string[];
  /** Parent assembly for nested groups. */
  parentId?: string;
};

export const MAX_GROUPS = 24;
export const MAX_GROUP_DEPTH = 8;

/** All node ids in a group subtree, including nested child groups. */
export function groupNodeIds(groups: readonly SceneGroup[], groupId: string, seen = new Set<string>()): string[] {
  if (seen.has(groupId)) return [];
  seen.add(groupId);
  const group = groups.find((item) => item.id === groupId);
  if (!group) return [];
  const ids = new Set(group.nodeIds);
  for (const child of groups) {
    if (child.parentId !== groupId) continue;
    for (const id of groupNodeIds(groups, child.id, seen)) ids.add(id);
  }
  return [...ids];
}

/** Root groups have depth 0. */
export function groupDepth(groups: readonly SceneGroup[], groupId: string): number {
  let depth = 0;
  let current = groups.find((item) => item.id === groupId);
  const seen = new Set<string>();
  while (current?.parentId && !seen.has(current.id)) {
    seen.add(current.id);
    const parentId = current.parentId;
    depth += 1;
    current = groups.find((item) => item.id === parentId);
  }
  return depth;
}

export function nodeGroup(groups: readonly SceneGroup[], nodeId: string): SceneGroup | undefined {
  return groups.find((item) => item.nodeIds.includes(nodeId));
}

export function isGroupAncestor(groups: readonly SceneGroup[], ancestorId: string, groupId: string): boolean {
  let current = groups.find((item) => item.id === groupId);
  const seen = new Set<string>();
  while (current?.parentId && !seen.has(current.id)) {
    if (current.parentId === ancestorId) return true;
    seen.add(current.id);
    const parentId = current.parentId;
    current = groups.find((item) => item.id === parentId);
  }
  return false;
}

/** Deepest group whose subtree contains every selected node. */
export function deepestGroupForNodes(groups: readonly SceneGroup[], nodeIds: readonly string[]): SceneGroup | undefined {
  if (!nodeIds.length) return undefined;
  let best: SceneGroup | undefined;
  let bestDepth = -1;
  for (const group of groups) {
    const members = new Set(groupNodeIds(groups, group.id));
    if (!nodeIds.every((id) => members.has(id))) continue;
    const depth = groupDepth(groups, group.id);
    if (depth > bestDepth) {
      best = group;
      bestDepth = depth;
    }
  }
  return best;
}

export const ANIMATION_PROPERTIES = ["position", "rotation", "scale", "color", "opacity"] as const;
export type AnimationProperty = (typeof ANIMATION_PROPERTIES)[number];
export type AnimationValue = Vec3 | number | string;
export type AnimationKeyframe = { t: number; value: AnimationValue };
export type AnimationTrack = { nodeId: string; property: AnimationProperty; keys: AnimationKeyframe[] };
export type AnimationDoc = { duration: number; tracks: AnimationTrack[] };
export const MAX_ANIMATION_TRACKS = 64;
export const MAX_KEYFRAMES = 64;

export function isAnimationProperty(value: unknown): value is AnimationProperty {
  return typeof value === "string" && (ANIMATION_PROPERTIES as readonly string[]).includes(value);
}

export function defaultAnimation(): AnimationDoc {
  return { duration: 4, tracks: [] };
}

export const MAX_RIGS = 12;
export const MAX_RIG_BONES = 12;
export const MAX_RIG_KEYS = 64;

export type RigBone = {
  id: string;
  name: string;
  /** Parent joint. Omit for a root bone. */
  parentId?: string;
  /** Joint head relative to the parent head, or the node base for a root. */
  offset: Vec3;
  /** Bone length along its local +Y axis, in meters. */
  length: number;
  /** Rest rotation in local Euler degrees. */
  rotation: Vec3;
};

export type RigPoseKey = {
  t: number;
  /** Local Euler rotations in degrees, keyed by bone id. */
  pose: Record<string, Vec3>;
};

export const MAX_RIG_WEIGHT_OVERRIDES = 4096;
export const MAX_RIG_WEIGHT_INFLUENCES = 4;

/** Painted skin weights for one vertex. Unpainted vertices keep automatic weights. */
export type RigWeightOverride = {
  vertex: number;
  boneIds: string[];
  weights: number[];
};

export type SceneRig = {
  id: string;
  name: string;
  /** The single mesh node driven by this rig. */
  nodeId: string;
  bones: RigBone[];
  keys: RigPoseKey[];
  /** Sparse per-vertex overrides authored by the weight brush. */
  weightOverrides?: RigWeightOverride[];
};

export function findRigForNode(rigs: readonly SceneRig[], nodeId: string): SceneRig | undefined {
  return rigs.find((rig) => rig.nodeId === nodeId);
}

/** Drop rigs whose mesh was deleted and keep one rig per node. */
export function normalizeRigs(rigs: readonly SceneRig[], live: Set<string>): SceneRig[] {
  const claimed = new Set<string>();
  const result: SceneRig[] = [];
  for (const rig of rigs) {
    if (!live.has(rig.nodeId) || claimed.has(rig.nodeId) || rig.bones.length === 0) continue;
    claimed.add(rig.nodeId);
    result.push(rig);
    if (result.length >= MAX_RIGS) break;
  }
  return result;
}

export const MAX_LODS = 24;
export const MAX_LOD_LEVELS = 6;
export const LOD_LEVEL_NAMES = ["High", "Medium", "Low", "Lowest", "LOD 4", "LOD 5"] as const;

export type SceneLodLevel = {
  nodeId: string;
  name: string;
  /** Camera distance in meters where this level starts being used. The first level is always 0. */
  distance: number;
};

export type SceneLod = {
  id: string;
  name: string;
  /** Highest detail first. Every level is an existing scene node. */
  levels: SceneLodLevel[];
};

export type SceneLodInfo = { lod: SceneLod; level: SceneLodLevel; index: number };

export function findLodForNode(lods: readonly SceneLod[], nodeId: string): SceneLodInfo | undefined {
  for (const lod of lods) {
    const index = lod.levels.findIndex((level) => level.nodeId === nodeId);
    if (index >= 0) return { lod, level: lod.levels[index], index };
  }
  return undefined;
}

/** Pick the last level whose start distance has been reached. */
export function lodLevelForDistance(levels: readonly SceneLodLevel[], distance: number): SceneLodLevel | null {
  if (!levels.length) return null;
  let active = levels[0];
  for (const level of levels) {
    if (distance + 0.0001 >= level.distance) active = level;
  }
  return active;
}

/** Keep only live, uniquely owned nodes and enforce an increasing distance ladder. */
export function normalizeLods(lods: readonly SceneLod[], live: Set<string>): SceneLod[] {
  const claimed = new Set<string>();
  const result: SceneLod[] = [];
  for (const lod of lods.slice(0, MAX_LODS)) {
    const levels: SceneLodLevel[] = [];
    let previous = 0;
    for (const level of lod.levels.slice(0, MAX_LOD_LEVELS)) {
      if (!live.has(level.nodeId) || claimed.has(level.nodeId)) continue;
      const distance = levels.length === 0
        ? 0
        : clamp(level.distance, previous + 0.1, 40, previous + 8);
      levels.push({
        nodeId: level.nodeId,
        name: typeof level.name === "string" && level.name.trim() ? level.name.trim().slice(0, 32) : LOD_LEVEL_NAMES[levels.length] ?? `LOD ${levels.length}`,
        distance: Math.round(distance * 10) / 10,
      });
      previous = distance;
    }
    if (levels.length < 2) continue;
    for (const level of levels) claimed.add(level.nodeId);
    result.push({
      id: lod.id,
      name: typeof lod.name === "string" && lod.name.trim() ? lod.name.trim().slice(0, 48) : `LOD ${result.length + 1}`,
      levels,
    });
  }
  return result;
}

export type SceneDoc = {
  version: 1;
  name: string;
  environment: EnvironmentId;
  nodes: SceneNode[];
  lights: SceneLight[];
  groups: SceneGroup[];
  camera: CameraDoc;
  animation: AnimationDoc;
  lods: SceneLod[];
  rigs: SceneRig[];
};

export type ToolCall = {
  tool: string;
  arguments: Record<string, unknown>;
};

export const NODE_CAP = 72;

export function defaultScene(): SceneDoc {
  return {
    version: 1,
    name: "Untitled",
    environment: "studio",
    nodes: [],
    lights: [],
    groups: [],
    camera: defaultCamera(),
    animation: defaultAnimation(),
    lods: [],
    rigs: [],
  };
}

export function isPrimitive(v: string): v is Primitive {
  return (PRIMITIVES as readonly string[]).includes(v);
}
export function isKit(v: string): v is KitId {
  return (KITS as readonly string[]).includes(v);
}
export function isLathe(v: string): v is LatheId {
  return (LATHES as readonly string[]).includes(v);
}
export function isExtrude(v: string): v is ExtrudeId {
  return (EXTRUDES as readonly string[]).includes(v);
}
export function isTexture(v: string): v is TextureKind {
  return (TEXTURES as readonly string[]).includes(v);
}
export function isEnvironment(v: string): v is EnvironmentId {
  return (ENVIRONMENTS as readonly string[]).includes(v);
}
export function isRecipe(v: string): v is RecipeId {
  return (RECIPES as readonly string[]).includes(v);
}

export function hex(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const m = value.trim().match(/^#?([0-9a-fA-F]{6})$/);
  return m ? `#${m[1].toLowerCase()}` : fallback;
}

export function clamp(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function imageSource(value: unknown): string {
  return typeof value === "string" &&
    value.length <= MAX_IMAGE_SOURCE &&
    new RegExp("^data:image/(png|jpeg|webp);base64,", "i").test(value)
    ? value
    : "";
}

export function material(partial: Partial<MaterialSpec> = {}): MaterialSpec {
  const texture = typeof partial.texture === "string" && isTexture(partial.texture) ? partial.texture : "none";
  const image = imageSource(partial.image);
  const normalImage = imageSource(partial.normalImage);
  const metallicRoughnessImage = imageSource(partial.metallicRoughnessImage);
  return {
    color: hex(partial.color, "#d2c1ab"),
    accent: partial.accent ? hex(partial.accent, "") : "",
    metalness: clamp(partial.metalness, 0, 1, 0.06),
    roughness: clamp(partial.roughness, 0, 1, 0.68),
    emissive: hex(partial.emissive, "#000000"),
    emissiveIntensity: clamp(partial.emissiveIntensity, 0, 5, 0),
    opacity: clamp(partial.opacity, 0.15, 1, 1),
    wireframe: Boolean(partial.wireframe),
    texture,
    textureScale: clamp(partial.textureScale, 0.25, 8, 1),
    shader: typeof partial.shader === "string" && isShader(partial.shader) ? partial.shader : "lit",
    shaderSpeed: clamp(partial.shaderSpeed, 0, 4, 1),
    image,
    imageName: image && typeof partial.imageName === "string" ? partial.imageName.trim().slice(0, 80) : "",
    normalImage,
    normalName: normalImage && typeof partial.normalName === "string" ? partial.normalName.trim().slice(0, 80) : "",
    normalScale: clamp(partial.normalScale, 0, 4, 1),
    metallicRoughnessImage,
    metallicRoughnessName:
      metallicRoughnessImage && typeof partial.metallicRoughnessName === "string"
        ? partial.metallicRoughnessName.trim().slice(0, 80)
        : "",
    uvScale: vec2(partial.uvScale, 0.1, 16) ?? [1, 1],
    uvOffset: vec2(partial.uvOffset, -8, 8) ?? [0, 0],
    uvRotation: clamp(partial.uvRotation, 0, 360, 0),
  };
}

export function mergeMaterial(base: MaterialSpec, partial: unknown): MaterialSpec {
  if (!partial || typeof partial !== "object") return base;
  const p = partial as Record<string, unknown>;
  const next: MaterialSpec = { ...base };
  if (typeof p.color === "string") next.color = hex(p.color, base.color);
  if (typeof p.accent === "string") next.accent = p.accent ? hex(p.accent, base.accent) : "";
  if (p.metalness !== undefined) next.metalness = clamp(p.metalness, 0, 1, base.metalness);
  if (p.roughness !== undefined) next.roughness = clamp(p.roughness, 0, 1, base.roughness);
  if (typeof p.emissive === "string") next.emissive = hex(p.emissive, base.emissive);
  if (p.emissiveIntensity !== undefined) {
    next.emissiveIntensity = clamp(p.emissiveIntensity, 0, 5, base.emissiveIntensity);
  }
  if (p.opacity !== undefined) next.opacity = clamp(p.opacity, 0.15, 1, base.opacity);
  if (typeof p.wireframe === "boolean") next.wireframe = p.wireframe;
  if (typeof p.texture === "string" && isTexture(p.texture)) next.texture = p.texture;
  if (p.textureScale !== undefined) next.textureScale = clamp(p.textureScale, 0.25, 8, base.textureScale);
  if (typeof p.shader === "string" && isShader(p.shader)) next.shader = p.shader;
  if (p.shaderSpeed !== undefined) next.shaderSpeed = clamp(p.shaderSpeed, 0, 4, base.shaderSpeed);
  if (typeof p.image === "string") {
    next.image = p.image;
    next.imageName = typeof p.imageName === "string" ? p.imageName : "";
  } else if (typeof p.imageName === "string" && next.image) {
    next.imageName = p.imageName;
  }
  if (typeof p.normalImage === "string") {
    next.normalImage = p.normalImage;
    next.normalName = typeof p.normalName === "string" ? p.normalName : "";
  } else if (typeof p.normalName === "string" && next.normalImage) {
    next.normalName = p.normalName;
  }
  if (p.normalScale !== undefined) next.normalScale = clamp(p.normalScale, 0, 4, next.normalScale);
  if (typeof p.metallicRoughnessImage === "string") {
    next.metallicRoughnessImage = p.metallicRoughnessImage;
    next.metallicRoughnessName = typeof p.metallicRoughnessName === "string" ? p.metallicRoughnessName : "";
  } else if (typeof p.metallicRoughnessName === "string" && next.metallicRoughnessImage) {
    next.metallicRoughnessName = p.metallicRoughnessName;
  }
  const uvScale = vec2(p.uvScale, 0.1, 16);
  if (uvScale) next.uvScale = uvScale;
  const uvOffset = vec2(p.uvOffset, -8, 8);
  if (uvOffset) next.uvOffset = uvOffset;
  if (p.uvRotation !== undefined) next.uvRotation = clamp(p.uvRotation, 0, 360, next.uvRotation);
  return material(next);
}

export function defaultParams(shape: Primitive, size = 1): Record<string, number> {
  const s = clamp(size, 0.05, 8, 1);
  switch (shape) {
    case "box":
      return { width: s, height: s, depth: s };
    case "sphere":
      return { radius: 0.5 * s };
    case "cylinder":
      return { radiusTop: 0.4 * s, radiusBottom: 0.4 * s, height: s };
    case "cone":
      return { radius: 0.45 * s, height: s };
    case "torus":
      return { radius: 0.42 * s, tube: 0.12 * s };
    case "plane":
      return { width: 2 * s, depth: 2 * s };
    case "capsule":
      return { radius: 0.22 * s, length: 0.7 * s };
    case "icosa":
    case "dodeca":
      return { radius: 0.5 * s };
    case "ring":
      return { radius: 0.45 * s, inner: 0.3 * s };
    default:
      return {};
  }
}

/** Dimensions each primitive actually renders with. */
export const PRIMITIVE_PARAM_KEYS: Record<Primitive, readonly string[]> = {
  box: ["width", "height", "depth"],
  sphere: ["radius"],
  cylinder: ["radiusTop", "radiusBottom", "height"],
  cone: ["radius", "height"],
  torus: ["radius", "tube"],
  plane: ["width", "depth"],
  capsule: ["radius", "length"],
  icosa: ["radius"],
  ring: ["radius", "inner"],
  dodeca: ["radius"],
};

export const PRIMITIVE_MIN = 0.02;
export const PRIMITIVE_MAX = 24;

export function vec2(value: unknown, min: number, max: number): [number, number] | null {
  if (!Array.isArray(value) || value.length < 2) return null;
  const nums = value.slice(0, 2).map((n) => Number(n));
  if (nums.some((n) => !Number.isFinite(n))) return null;
  return nums.map((n) => Math.min(max, Math.max(min, n))) as [number, number];
}

export function vec3(value: unknown, min: number, max: number): Vec3 | null {
  if (!Array.isArray(value) || value.length < 3) return null;
  const nums = value.slice(0, 3).map((n) => Number(n));
  if (nums.some((n) => !Number.isFinite(n))) return null;
  return nums.map((n) => Math.min(max, Math.max(min, n))) as Vec3;
}

function numRecord(value: unknown): Record<string, number> {
  if (!value || typeof value !== "object") return {};
  const out: Record<string, number> = {};
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    if (typeof val === "number" && Number.isFinite(val)) out[key] = val;
  }
  return out;
}

function sanitizeScale(value: unknown): Vec3 {
  const scale = vec3(value, -30, 30);
  if (!scale) return [1, 1, 1];
  return scale.map((n) => (Math.abs(n) < 0.05 ? 0.05 * Math.sign(n || 1) : n)) as Vec3;
}

const MAX_MODEL_SOURCE = 12_000_000;

function sanitizeModelSlots(value: unknown): ModelMaterialSlot[] {
  if (!Array.isArray(value)) return [];
  const slots: ModelMaterialSlot[] = [];
  const ids = new Set<string>();
  for (const item of value.slice(0, MAX_MODEL_SLOTS)) {
    if (!item || typeof item !== "object") continue;
    const raw = item as Partial<ModelMaterialSlot>;
    let id =
      typeof raw.id === "string" && raw.id.trim() ? raw.id.trim().slice(0, 40) : `slot-${slots.length}`;
    while (ids.has(id)) id = `slot-${slots.length}-${ids.size}`;
    ids.add(id);
    const override = raw.override && typeof raw.override === "object" ? material(raw.override) : undefined;
    slots.push({
      id,
      name: typeof raw.name === "string" && raw.name.trim() ? raw.name.trim().slice(0, 80) : `Material ${slots.length + 1}`,
      color: hex(raw.color, "#d2c1ab"),
      ...(override ? { override } : {}),
    });
  }
  return slots;
}

function sanitizeModel(value: unknown): ImportedModel | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Partial<ImportedModel>;
  const format = raw.format;
  if (format !== "glb" && format !== "obj") return null;
  if (typeof raw.source !== "string" || !raw.source.startsWith("data:") || raw.source.length > MAX_MODEL_SOURCE) return null;
  const size = vec3(raw.size, 0.001, 1000);
  if (!size) return null;
  const triangles = typeof raw.triangles === "number" && Number.isFinite(raw.triangles) ? Math.max(0, Math.round(raw.triangles)) : 0;
  return {
    name: typeof raw.name === "string" && raw.name.trim() ? raw.name.trim().slice(0, 80) : "model",
    format,
    source: raw.source,
    size,
    triangles,
    materialSlots: sanitizeModelSlots(raw.materialSlots),
  };
}

function sanitizeProfilePoint(value: unknown, lathe: boolean): ProfilePoint | null {
  if (!Array.isArray(value) || value.length < 2) return null;
  const x = Number(value[0]);
  const y = Number(value[1]);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const px = lathe ? clamp(x, 0, PROFILE_SPAN, 0) : clamp(x, -PROFILE_SPAN, PROFILE_SPAN, 0);
  const py = lathe ? clamp(y, 0, PROFILE_SPAN, 0) : clamp(y, -PROFILE_SPAN, PROFILE_SPAN, 0);
  return [Math.round(px * 1000) / 1000, Math.round(py * 1000) / 1000];
}

export function sanitizeProfile(value: unknown, kind: "lathe" | "extrude"): SceneProfile | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Partial<SceneProfile>;
  if (!Array.isArray(raw.points)) return null;
  const lathe = kind === "lathe";
  const points: ProfilePoint[] = [];
  for (const item of raw.points.slice(0, PROFILE_POINTS_MAX)) {
    const point = sanitizeProfilePoint(item, lathe);
    if (!point) continue;
    const last = points.at(-1);
    if (last && last[0] === point[0] && last[1] === point[1]) continue;
    points.push(point);
  }
  if (points.length < PROFILE_POINTS_MIN) return null;
  const profile: SceneProfile = { points };
  if (kind === "extrude" && Array.isArray(raw.holes)) {
    const holes: ProfilePoint[][] = [];
    for (const entry of raw.holes.slice(0, PROFILE_HOLES_MAX)) {
      if (!Array.isArray(entry)) continue;
      const hole: ProfilePoint[] = [];
      for (const item of entry.slice(0, PROFILE_POINTS_MAX)) {
        const point = sanitizeProfilePoint(item, false);
        if (point) hole.push(point);
      }
      if (hole.length >= PROFILE_POINTS_MIN + 1) holes.push(hole);
    }
    if (holes.length) profile.holes = holes;
  }
  if (kind === "extrude") {
    if (typeof raw.depth === "number" && Number.isFinite(raw.depth)) {
      profile.depth = Math.round(clamp(raw.depth, PROFILE_DEPTH_MIN, PROFILE_DEPTH_MAX, 0.4) * 1000) / 1000;
    }
    if (typeof raw.bevel === "number" && Number.isFinite(raw.bevel)) {
      profile.bevel = Math.round(clamp(raw.bevel, 0, PROFILE_BEVEL_MAX, 0.025) * 1000) / 1000;
    }
  }
  if (typeof raw.segments === "number" && Number.isFinite(raw.segments)) {
    profile.segments = Math.round(clamp(raw.segments, PROFILE_SEGMENTS_MIN, PROFILE_SEGMENTS_MAX, lathe ? 20 : 6));
  }
  return profile;
}

function sanitizeNode(value: unknown): SceneNode | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Partial<SceneNode>;
  const kind = raw.kind;
  let shape = typeof raw.shape === "string" ? raw.shape : "";
  if (kind !== "primitive" && kind !== "kit" && kind !== "lathe" && kind !== "extrude" && kind !== "lowpoly" && kind !== "model") return null;
  let mesh: PolyMesh | undefined;
  let model: ImportedModel | undefined;
  if (kind === "model") {
    model = sanitizeModel(raw.model) ?? undefined;
    if (!model) return null;
    shape = model.format;
  } else {
    if (kind === "primitive" && !isPrimitive(shape)) return null;
    if (kind === "kit" && !isKit(shape)) return null;
    if (kind === "lathe" && !isLathe(shape)) return null;
    if (kind === "extrude" && !isExtrude(shape)) return null;
    if (kind === "lowpoly") {
      if (shape === "custom") {
        mesh = sanitizeMesh(raw.mesh);
        if (!mesh) return null;
      } else if (!isLowpoly(shape)) return null;
    }
  }
  const params = kind === "primitive" && isPrimitive(shape)
    ? { ...defaultParams(shape, 1), ...numRecord(raw.params) }
    : kind === "model"
      ? {}
      : numRecord(raw.params);
  const profile = kind === "lathe" || kind === "extrude" ? sanitizeProfile(raw.profile, kind) : null;
  const shading = kind === "lowpoly" && isShading(raw.shading) ? raw.shading : undefined;
  return {
    id: typeof raw.id === "string" && raw.id.length < 40 ? raw.id : `n${Math.random().toString(36).slice(2, 8)}`,
    name: typeof raw.name === "string" && raw.name.trim() ? raw.name.trim().slice(0, 48) : kind === "model" ? model?.name ?? "model" : shape,
    kind,
    shape,
    params,
    ...(profile ? { profile } : {}),
    position: vec3(raw.position, -40, 40) ?? [0, 0, 0],
    rotation: vec3(raw.rotation, -720, 720) ?? [0, 0, 0],
    scale: sanitizeScale(raw.scale),
    pivot: vec3(raw.pivot, -40, 40) ?? [0, 0, 0],
    material: material(raw.material ?? {}),
    visible: raw.visible !== false,
    ...(shading ? { shading } : {}),
    ...(shading === "creased" ? { creaseAngle: clamp(raw.creaseAngle, 1, 180, 40) } : {}),
    ...(mesh ? { mesh } : {}),
    ...(model ? { model } : {}),
  };
}

function sanitizeLods(value: unknown, live: Set<string>): SceneLod[] {
  if (!Array.isArray(value)) return [];
  const ids = new Set<string>();
  const candidates: SceneLod[] = [];
  for (const item of value.slice(0, MAX_LODS)) {
    if (!item || typeof item !== "object") continue;
    const raw = item as Partial<SceneLod>;
    let id = typeof raw.id === "string" && raw.id.length > 0 && raw.id.length < 40 ? raw.id : `lod${candidates.length + 1}`;
    let suffix = candidates.length + 1;
    while (ids.has(id)) id = `lod${suffix++}`;
    const levels: SceneLodLevel[] = [];
    if (Array.isArray(raw.levels)) {
      for (const entry of raw.levels.slice(0, MAX_LOD_LEVELS)) {
        if (!entry || typeof entry !== "object") continue;
        const level = entry as Partial<SceneLodLevel>;
        if (typeof level.nodeId !== "string") continue;
        levels.push({
          nodeId: level.nodeId,
          name: typeof level.name === "string" && level.name.trim() ? level.name.trim().slice(0, 32) : LOD_LEVEL_NAMES[levels.length] ?? `LOD ${levels.length}`,
          distance: typeof level.distance === "number" && Number.isFinite(level.distance) ? Math.min(40, Math.max(0, level.distance)) : 0,
        });
      }
    }
    ids.add(id);
    candidates.push({
      id,
      name: typeof raw.name === "string" && raw.name.trim() ? raw.name.trim().slice(0, 48) : `LOD ${candidates.length + 1}`,
      levels,
    });
  }
  return normalizeLods(candidates, live);
}

function docId(value: unknown, prefix: string, used: Set<string>): string {
  const base = typeof value === "string" && value.trim()
    ? value.trim().slice(0, 40).replace(/[^a-zA-Z0-9_-]/g, "_")
    : prefix;
  let id = base || prefix;
  let suffix = 2;
  while (used.has(id)) id = `${base || prefix}_${suffix++}`.slice(0, 40);
  used.add(id);
  return id;
}

function sanitizeWeightOverrides(value: unknown, boneIds: Set<string>): RigWeightOverride[] {
  if (!Array.isArray(value)) return [];
  const byVertex = new Map<number, RigWeightOverride>();
  for (const item of value.slice(0, MAX_RIG_WEIGHT_OVERRIDES)) {
    if (!item || typeof item !== "object") continue;
    const raw = item as Partial<RigWeightOverride>;
    const vertex = Number(raw.vertex);
    if (!Number.isInteger(vertex) || vertex < 0) continue;
    const rawBoneIds = Array.isArray(raw.boneIds) ? raw.boneIds : [];
    const rawWeights = Array.isArray(raw.weights) ? raw.weights : [];
    const entries: Array<[string, number]> = [];
    const seen = new Set<string>();
    for (let index = 0; index < Math.min(rawBoneIds.length, rawWeights.length, MAX_RIG_WEIGHT_INFLUENCES); index += 1) {
      const boneId = rawBoneIds[index];
      const weight = Number(rawWeights[index]);
      if (typeof boneId !== "string" || !boneIds.has(boneId) || seen.has(boneId)) continue;
      if (!Number.isFinite(weight) || weight <= 0.0001) continue;
      seen.add(boneId);
      entries.push([boneId, weight]);
    }
    const total = entries.reduce((sum, [, weight]) => sum + weight, 0);
    if (total <= 0) continue;
    byVertex.set(vertex, {
      vertex,
      boneIds: entries.map(([boneId]) => boneId),
      weights: entries.map(([, weight]) => Math.round((weight / total) * 10000) / 10000),
    });
  }
  return [...byVertex.values()]
    .sort((a, b) => a.vertex - b.vertex)
    .slice(0, MAX_RIG_WEIGHT_OVERRIDES);
}

function sanitizeRigs(value: unknown, live: Set<string>, duration: number): SceneRig[] {
  if (!Array.isArray(value)) return [];
  const rigIds = new Set<string>();
  const claimedNodes = new Set<string>();
  const rigs: SceneRig[] = [];
  for (const item of value.slice(0, MAX_RIGS)) {
    if (!item || typeof item !== "object") continue;
    const raw = item as Partial<SceneRig>;
    if (typeof raw.nodeId !== "string" || !live.has(raw.nodeId) || claimedNodes.has(raw.nodeId)) continue;
    const boneIds = new Set<string>();
    const bones: RigBone[] = [];
    const rawBones = Array.isArray(raw.bones) ? raw.bones.slice(0, MAX_RIG_BONES) : [];
    for (const [index, entry] of rawBones.entries()) {
      if (!entry || typeof entry !== "object") continue;
      const rawBone = entry as Partial<RigBone>;
      const id = docId(rawBone.id, `b${index}`, boneIds);
      const parentId = typeof rawBone.parentId === "string" && boneIds.has(rawBone.parentId) ? rawBone.parentId : undefined;
      const offset = vec3(rawBone.offset, -8, 8) ?? (parentId ? [0, 0.35, 0] : [0, 0, 0]);
      bones.push({
        id,
        name: typeof rawBone.name === "string" && rawBone.name.trim() ? rawBone.name.trim().slice(0, 32) : `Bone ${bones.length + 1}`,
        ...(parentId ? { parentId } : {}),
        offset,
        length: clamp(rawBone.length, 0.02, 8, 0.35),
        rotation: vec3(rawBone.rotation, -720, 720) ?? [0, 0, 0],
      });
    }
    if (!bones.length) continue;
    const weightOverrides = sanitizeWeightOverrides(raw.weightOverrides, boneIds);
    const byTime = new Map<number, RigPoseKey>();
    if (Array.isArray(raw.keys)) {
      for (const entry of raw.keys.slice(0, MAX_RIG_KEYS)) {
        if (!entry || typeof entry !== "object") continue;
        const key = entry as Partial<RigPoseKey>;
        const t = Math.round(clamp(key.t, 0, duration, 0) * 1000) / 1000;
        const source = key.pose && typeof key.pose === "object" ? key.pose as Record<string, unknown> : {};
        const pose: Record<string, Vec3> = {};
        for (const bone of bones) {
          const rotation = vec3(source[bone.id], -720, 720);
          if (rotation) pose[bone.id] = rotation;
        }
        if (!Object.keys(pose).length) continue;
        byTime.set(t, { t, pose });
      }
    }
    const keys = [...byTime.values()].sort((a, b) => a.t - b.t);
    const id = docId(raw.id, `rig${rigs.length + 1}`, rigIds);
    rigs.push({
      id,
      name: typeof raw.name === "string" && raw.name.trim() ? raw.name.trim().slice(0, 48) : `Rig ${rigs.length + 1}`,
      nodeId: raw.nodeId,
      bones,
      keys,
      ...(weightOverrides.length ? { weightOverrides } : {}),
    });
    claimedNodes.add(raw.nodeId);
  }
  return rigs;
}

function sanitizeAnimation(value: unknown, live: Set<string>): AnimationDoc {
  const raw = value && typeof value === "object" ? (value as Partial<AnimationDoc>) : {};
  const duration = clamp(raw.duration, 0.5, 60, 4);
  const tracks: AnimationTrack[] = [];
  const seen = new Set<string>();
  if (!Array.isArray(raw.tracks)) return { duration, tracks };
  for (const item of raw.tracks.slice(0, MAX_ANIMATION_TRACKS)) {
    if (!item || typeof item !== "object") continue;
    const track = item as Partial<AnimationTrack>;
    if (typeof track.nodeId !== "string" || !live.has(track.nodeId)) continue;
    if (!isAnimationProperty(track.property)) continue;
    const key = `${track.nodeId}:${track.property}`;
    if (seen.has(key)) continue;
    const byTime = new Map<number, AnimationValue>();
    const rawKeys = Array.isArray(track.keys) ? track.keys.slice(0, MAX_KEYFRAMES) : [];
    for (const entry of rawKeys) {
      if (!entry || typeof entry !== "object") continue;
      const frame = entry as Partial<AnimationKeyframe>;
      const t = clamp(frame.t, 0, duration, 0);
      let next: AnimationValue;
      if (track.property === "color") {
        if (typeof frame.value !== "string") continue;
        next = hex(frame.value, "#d2c1ab");
      } else if (track.property === "opacity") {
        if (typeof frame.value !== "number" || !Number.isFinite(frame.value)) continue;
        next = clamp(frame.value, 0.15, 1, 1);
      } else {
        const vec = vec3(frame.value, -720, 720);
        if (!vec) continue;
        next = vec;
      }
      byTime.set(t, next);
    }
    const keys = [...byTime.entries()]
      .sort(([a], [b]) => a - b)
      .map(([t, value]) => ({ t, value }));
    if (!keys.length) continue;
    seen.add(key);
    tracks.push({ nodeId: track.nodeId, property: track.property, keys });
  }
  return { duration, tracks };
}

export function sanitizeScene(value: unknown): SceneDoc {
  const base = defaultScene();
  if (!value || typeof value !== "object") return base;
  const raw = value as Partial<SceneDoc>;
  const nodes = (Array.isArray(raw.nodes) ? raw.nodes : [])
    .slice(0, NODE_CAP)
    .map(sanitizeNode)
    .filter((n): n is SceneNode => n !== null);
  const lights: SceneLight[] = [];
  if (Array.isArray(raw.lights)) {
    for (const item of raw.lights.slice(0, 8)) {
      if (!item || typeof item !== "object") continue;
      const light = item as Partial<SceneLight>;
      lights.push({
        id: typeof light.id === "string" ? light.id.slice(0, 40) : `l${lights.length}`,
        color: hex(light.color, "#ffb15a"),
        intensity: clamp(light.intensity, 0, 40, 4),
        position: vec3(light.position, -40, 40) ?? [0, 1.5, 0],
        distance: clamp(light.distance, 0.4, 40, 8),
      });
    }
  }
  const live = new Set(nodes.map((node) => node.id));
  const groups = sanitizeGroups(raw.groups, live);
  const animation = sanitizeAnimation(raw.animation, live);

  return {
    version: 1,
    name: typeof raw.name === "string" && raw.name.trim() ? raw.name.trim().slice(0, 48) : "Untitled",
    environment: typeof raw.environment === "string" && isEnvironment(raw.environment) ? raw.environment : "studio",
    camera: sanitizeCamera(raw.camera),
    nodes,
    lights,
    groups,
    animation,
    lods: sanitizeLods(raw.lods, live),
    rigs: sanitizeRigs(raw.rigs, live, animation.duration),
  };
}

function sanitizeGroups(value: unknown, live: Set<string>): SceneGroup[] {
  if (!Array.isArray(value)) return [];
  const claimed = new Set<string>();
  const groupIds = new Set<string>();
  const groups: SceneGroup[] = [];
  for (const item of value.slice(0, MAX_GROUPS)) {
    if (!item || typeof item !== "object") continue;
    const raw = item as Partial<SceneGroup>;
    let id =
      typeof raw.id === "string" && raw.id.length > 0 && raw.id.length < 40
        ? raw.id
        : `g${groups.length + 1}`;
    let suffix = groups.length + 1;
    while (groupIds.has(id)) id = `g${suffix++}`;
    const nodeIds = (Array.isArray(raw.nodeIds) ? raw.nodeIds : [])
      .filter((nodeId): nodeId is string => typeof nodeId === "string" && live.has(nodeId) && !claimed.has(nodeId))
      .slice(0, NODE_CAP);
    for (const nodeId of nodeIds) claimed.add(nodeId);
    groupIds.add(id);
    groups.push({
      id,
      name: typeof raw.name === "string" && raw.name.trim() ? raw.name.trim().slice(0, 48) : `Group ${groups.length + 1}`,
      nodeIds,
      ...(typeof raw.parentId === "string" && raw.parentId ? { parentId: raw.parentId } : {}),
    });
  }
  const byId = new Map(groups.map((group) => [group.id, group]));
  for (const group of groups) {
    if (!group.parentId) continue;
    if (group.parentId === group.id || !byId.has(group.parentId)) {
      delete group.parentId;
      continue;
    }
    let cursor = byId.get(group.parentId);
    const seen = new Set<string>([group.id]);
    let depth = 0;
    while (cursor) {
      if (seen.has(cursor.id)) {
        delete group.parentId;
        break;
      }
      seen.add(cursor.id);
      depth += 1;
      if (depth > MAX_GROUP_DEPTH) {
        delete group.parentId;
        break;
      }
      cursor = cursor.parentId ? byId.get(cursor.parentId) : undefined;
    }
  }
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
    const { parentId: _parentId, ...rest } = group;
    return rest;
  });
}

export function estimateTris(node: SceneNode): number {
  if (node.kind === "model") return node.model?.triangles ?? 0;
  if (node.kind === "primitive") {
    switch (node.shape) {
      case "box":
        return 12;
      case "plane":
        return 2;
      case "sphere":
        return 384;
      case "icosa":
        return 20;
      case "dodeca":
        return 36;
      case "ring":
        return 64;
      case "torus":
        return 384;
      default:
        return 168;
    }
  }
  if (node.kind === "kit") return 220;
  if (node.kind === "lathe") {
    if (!node.profile) return 320;
    return Math.max(0, Math.round((node.profile.segments ?? 20) * (node.profile.points.length - 1) * 2));
  }
  if (node.kind === "lowpoly") return node.mesh ? node.mesh.indices.length / 3 : lowpolyTris(node.shape);
  return 96;
}

export function describeScene(scene: SceneDoc): string {
  const tris = scene.nodes.reduce((sum, node) => sum + estimateTris(node), 0);
  const cam = scene.camera;
  const lines = [
    `Scene "${scene.name}" environment=${scene.environment} nodes=${scene.nodes.length} lights=${scene.lights.length} lods=${scene.lods.length} rigs=${scene.rigs.length} tris≈${tris}`,
    `camera distance=${cam.distance.toFixed(2)} yaw=${cam.yaw.toFixed(1)} pitch=${cam.pitch.toFixed(1)} target=${cam.target.map((n) => n.toFixed(2)).join(",")}`,
    `animation duration=${scene.animation.duration.toFixed(2)}s tracks=${scene.animation.tracks.length}`,
  ];
  for (const node of scene.nodes) {
    const p = node.position.map((n) => n.toFixed(2)).join(",");
    const shade = node.material.shader === "lit" ? "" : ` shader=${node.material.shader}`;
    const group = nodeGroup(scene.groups, node.id);
    const grouped = group ? ` group=${group.id}:${group.name}` : "";
    const lod = findLodForNode(scene.lods, node.id);
    const lodLabel = lod ? ` lod=${lod.lod.name}:${lod.level.name}@${lod.level.distance}m` : "";
    const pivot = node.pivot.some((n) => Math.abs(n) > 0.0001) ? ` pivot=${node.pivot.map((n) => n.toFixed(2)).join(",")}` : "";
    const profile = node.profile
      ? ` profile=${node.profile.points.length}pt${node.profile.holes?.length ? `+${node.profile.holes.length}hole` : ""}`
      : "";
    const box = nodeWorldBox(node);
    const size = [box.max[0] - box.min[0], box.max[1] - box.min[1], box.max[2] - box.min[2]]
      .map((value) => value.toFixed(2))
      .join("x");
    lines.push(`- ${node.id} ${node.name} ${node.kind}:${node.shape} pos=${p} size=${size} tris=${estimateTris(node)} ${node.material.color} tex=${node.material.texture}${shade}${grouped}${lodLabel}${pivot}${profile}`);
  }
  for (const group of scene.groups) {
    const total = groupNodeIds(scene.groups, group.id);
    const children = scene.groups.filter((item) => item.parentId === group.id).length;
    lines.push(
      `- group ${group.id} "${group.name}"${group.parentId ? ` parent=${group.parentId}` : ""} direct=${group.nodeIds.join(",") || "-"} nodes=${total.join(",")}${children ? ` children=${children}` : ""}`,
    );
  }
  for (const lod of scene.lods) {
    lines.push(
      `- lod ${lod.id} "${lod.name}" levels=${lod.levels.map((level) => `${level.nodeId}:${level.name}@${level.distance}m`).join(",")}`,
    );
  }
  for (const rig of scene.rigs) {
    lines.push(
      `- rig ${rig.id} "${rig.name}" node=${rig.nodeId} bones=${rig.bones.map((bone) => bone.name).join(",")} keys=${rig.keys.length}`,
    );
  }
  return lines.join("\n");
}

export function coerceCall(raw: unknown): ToolCall | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  const name = record.tool ?? record.name;
  if (typeof name !== "string" || !name.trim()) return null;
  const tool = name.startsWith("meshwick_") ? name : `meshwick_${name}`;
  if (record.arguments && typeof record.arguments === "object") {
    return { tool, arguments: { ...(record.arguments as Record<string, unknown>) } };
  }
  if (record.args && typeof record.args === "object") {
    return { tool, arguments: { ...(record.args as Record<string, unknown>) } };
  }
  const args: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) {
    if (key === "tool" || key === "name" || key === "arguments" || key === "args") continue;
    args[key] = value;
  }
  return { tool, arguments: args };
}
