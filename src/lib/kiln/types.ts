import { isLowpoly, sanitizeMesh, lowpolyTris, type PolyMesh } from "./lowpoly";
import { isShader, type ShaderId } from "./shaders";

export const PRIMITIVES = [
  "box",
  "sphere",
  "cylinder",
  "cone",
  "torus",
  "plane",
  "capsule",
  "icosa",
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
  /** Image repeat across the model UVs. */
  uvScale: [number, number];
  uvOffset: [number, number];
  /** Image rotation in degrees around the UV centre. */
  uvRotation: number;
};

export type ModelFormat = "glb" | "obj";

export type ImportedModel = {
  name: string;
  format: ModelFormat;
  /** A data URL, embedded so saved projects remain portable without a separate asset server. */
  source: string;
  /** Original local bounds in meters, after the import is normalised to a base-centred origin. */
  size: Vec3;
  triangles: number;
};

export type NodeKind = "primitive" | "kit" | "lathe" | "extrude" | "lowpoly" | "model";

export type SceneNode = {
  id: string;
  name: string;
  kind: NodeKind;
  shape: string;
  params: Record<string, number>;
  position: Vec3;
  rotation: Vec3;
  scale: Vec3;
  /** Local-space point that rotation and scaling happen around. */
  pivot: Vec3;
  material: MaterialSpec;
  visible: boolean;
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
  nodeIds: string[];
};

export type SceneDoc = {
  version: 1;
  name: string;
  environment: EnvironmentId;
  nodes: SceneNode[];
  lights: SceneLight[];
  groups: SceneGroup[];
  camera: CameraDoc;
};

export type ToolCall = {
  tool: string;
  arguments: Record<string, unknown>;
};

export const NODE_CAP = 72;

export function defaultScene(): SceneDoc {
  return { version: 1, name: "Untitled", environment: "studio", nodes: [], lights: [], groups: [], camera: defaultCamera() };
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

export function material(partial: Partial<MaterialSpec> = {}): MaterialSpec {
  const texture = typeof partial.texture === "string" && isTexture(partial.texture) ? partial.texture : "none";
  const image =
    typeof partial.image === "string" &&
    partial.image.length <= MAX_IMAGE_SOURCE &&
    new RegExp("^data:image/(png|jpeg|webp);base64,", "i").test(partial.image)
      ? partial.image
      : "";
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
      return { radius: 0.5 * s };
    default:
      return {};
  }
}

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
  };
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
  return {
    id: typeof raw.id === "string" && raw.id.length < 40 ? raw.id : `n${Math.random().toString(36).slice(2, 8)}`,
    name: typeof raw.name === "string" && raw.name.trim() ? raw.name.trim().slice(0, 48) : kind === "model" ? model?.name ?? "model" : shape,
    kind,
    shape,
    params,
    position: vec3(raw.position, -40, 40) ?? [0, 0, 0],
    rotation: vec3(raw.rotation, -720, 720) ?? [0, 0, 0],
    scale: sanitizeScale(raw.scale),
    pivot: vec3(raw.pivot, -40, 40) ?? [0, 0, 0],
    material: material(raw.material ?? {}),
    visible: raw.visible !== false,
    ...(mesh ? { mesh } : {}),
    ...(model ? { model } : {}),
  };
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
  const claimed = new Set<string>();
  const groupIds = new Set<string>();
  const groups: SceneGroup[] = [];
  if (Array.isArray(raw.groups)) {
    for (const item of raw.groups.slice(0, 24)) {
      if (!item || typeof item !== "object") continue;
      const group = item as Partial<SceneGroup>;
      const id =
        typeof group.id === "string" && group.id.length > 0 && group.id.length < 40
          ? group.id
          : `g${groups.length + 1}`;
      if (groupIds.has(id)) continue;
      const nodeIds = (Array.isArray(group.nodeIds) ? group.nodeIds : [])
        .filter((value): value is string => typeof value === "string" && live.has(value) && !claimed.has(value))
        .slice(0, NODE_CAP);
      if (nodeIds.length === 0) continue;
      for (const nodeId of nodeIds) claimed.add(nodeId);
      groupIds.add(id);
      groups.push({
        id,
        name: typeof group.name === "string" && group.name.trim() ? group.name.trim().slice(0, 48) : `Group ${groups.length + 1}`,
        nodeIds,
      });
    }
  }
  return {
    version: 1,
    name: typeof raw.name === "string" && raw.name.trim() ? raw.name.trim().slice(0, 48) : "Untitled",
    environment: typeof raw.environment === "string" && isEnvironment(raw.environment) ? raw.environment : "studio",
    camera: sanitizeCamera(raw.camera),
    nodes,
    lights,
    groups,
  };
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
      case "torus":
        return 384;
      default:
        return 168;
    }
  }
  if (node.kind === "kit") return 220;
  if (node.kind === "lathe") return 320;
  if (node.kind === "lowpoly") return node.mesh ? node.mesh.indices.length / 3 : lowpolyTris(node.shape);
  return 96;
}

export function describeScene(scene: SceneDoc): string {
  const tris = scene.nodes.reduce((sum, node) => sum + estimateTris(node), 0);
  const cam = scene.camera;
  const lines = [
    `Scene "${scene.name}" environment=${scene.environment} nodes=${scene.nodes.length} lights=${scene.lights.length} tris≈${tris}`,
    `camera distance=${cam.distance.toFixed(2)} yaw=${cam.yaw.toFixed(1)} pitch=${cam.pitch.toFixed(1)} target=${cam.target.map((n) => n.toFixed(2)).join(",")}`,
  ];
  for (const node of scene.nodes) {
    const p = node.position.map((n) => n.toFixed(2)).join(",");
    const shade = node.material.shader === "lit" ? "" : ` shader=${node.material.shader}`;
    const group = scene.groups.find((item) => item.nodeIds.includes(node.id));
    const grouped = group ? ` group=${group.id}:${group.name}` : "";
    const pivot = node.pivot.some((n) => Math.abs(n) > 0.0001) ? ` pivot=${node.pivot.map((n) => n.toFixed(2)).join(",")}` : "";
    lines.push(`- ${node.id} ${node.name} ${node.kind}:${node.shape} pos=${p} ${node.material.color} tex=${node.material.texture}${shade}${grouped}${pivot}`);
  }
  for (const group of scene.groups) {
    lines.push(`- group ${group.id} "${group.name}" nodes=${group.nodeIds.join(",")}`);
  }
  return lines.join("\n");
}

export function coerceCall(raw: unknown): ToolCall | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  const name = record.tool ?? record.name;
  if (typeof name !== "string" || !name.trim()) return null;
  const tool = name.startsWith("kiln_") ? name : `kiln_${name}`;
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
