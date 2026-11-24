import { nodeWorldBox } from "./bounds";
import {
  MAX_GROUPS,
  MAX_LODS,
  MAX_RIGS,
  NODE_CAP,
  defaultScene,
  estimateTris,
  groupNodeIds,
  hex,
  sanitizeScene,
  vec3,
  type SceneDoc,
  type SceneGroup,
  type SceneLod,
  type SceneNode,
  type SceneRig,
  type Vec3,
} from "./types";

export const ASSET_LIMIT = 60;
export const ASSET_BYTES_LIMIT = 6_000_000;
/** Cap on a prefab thumbnail data URL, kept small so cards stay cheap to sync. */
export const ASSET_THUMBNAIL_MAX = 48_000;

const NAME_MAX = 48;
const DESCRIPTION_MAX = 240;
const TAG_MAX = 24;

export const ASSET_TOOL_NAMES = new Set([
  "meshwick_list_assets",
  "meshwick_save_asset",
  "meshwick_add_asset",
  "meshwick_delete_asset",
]);

/** A user-authored prefab saved in the browser-local library. */
export type PrefabAsset = {
  id: string;
  kind: "prefab";
  name: string;
  description: string;
  tags: string[];
  createdAt: number;
  updatedAt: number;
  /** Swatch colour for the library card. */
  color: string;
  /** Small JPEG/PNG preview of the viewport at save time. Empty when none. */
  thumbnail: string;
  /** Mesh and group fragment. IDs are remapped when the asset is placed. */
  nodes: SceneNode[];
  groups: SceneGroup[];
  lods: SceneLod[];
  rigs: SceneRig[];
};

export type AssetSummary = {
  id: string;
  name: string;
  kind: "prefab";
  description: string;
  tags: string[];
  nodes: number;
  triangles: number;
  color: string;
  thumbnail: string;
  updatedAt: number;
};

export type AssetToolResult = {
  scene: SceneDoc;
  assets: PrefabAsset[];
  note: string;
  ok?: boolean;
  assetMutates?: boolean;
};

function cleanText(value: unknown, max: number, fallback = ""): string {
  if (typeof value !== "string") return fallback;
  return value.trim().slice(0, max) || fallback;
}

function cleanTags(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") continue;
    const tag = item.trim().slice(0, TAG_MAX);
    if (!tag || seen.has(tag)) continue;
    seen.add(tag);
    tags.push(tag);
    if (tags.length >= 8) break;
  }
  return tags;
}

function now(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.round(value) : Date.now();
}

function colorOf(nodes: readonly SceneNode[]): string {
  return nodes[0]?.material.color ?? "#d2c1ab";
}

function cleanThumbnail(value: unknown): string {
  if (typeof value !== "string" || value.length > ASSET_THUMBNAIL_MAX) return "";
  return /^data:image\/(png|jpeg|webp);base64,/i.test(value) ? value : "";
}

function newAssetId(): string {
  return `a${Math.random().toString(36).slice(2, 10)}`;
}

function newNodeId(used: Set<string>): string {
  let id = "";
  do {
    id = `n${Math.random().toString(36).slice(2, 9)}`;
  } while (used.has(id));
  used.add(id);
  return id;
}

function newGroupId(used: Set<string>): string {
  let id = "";
  do {
    id = `g${Math.random().toString(36).slice(2, 9)}`;
  } while (used.has(id));
  used.add(id);
  return id;
}

function newLodId(used: Set<string>): string {
  let id = "";
  do {
    id = `lod${Math.random().toString(36).slice(2, 9)}`;
  } while (used.has(id));
  used.add(id);
  return id;
}

function newRigId(used: Set<string>): string {
  let id = "";
  do {
    id = `rig${Math.random().toString(36).slice(2, 9)}`;
  } while (used.has(id));
  used.add(id);
  return id;
}

export function assetLibraryBytes(assets: readonly PrefabAsset[]): number {
  return JSON.stringify(assets).length;
}

export function sanitizeAsset(value: unknown): PrefabAsset | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Partial<PrefabAsset>;
  if (raw.kind && raw.kind !== "prefab") return null;
  if (!Array.isArray(raw.nodes) || raw.nodes.length === 0) return null;
  const validated = sanitizeScene({
    version: 1,
    name: typeof raw.name === "string" ? raw.name : "Asset",
    environment: "studio",
    nodes: raw.nodes,
    lights: [],
    groups: Array.isArray(raw.groups) ? raw.groups : [],
    camera: defaultScene().camera,
    animation: { duration: 60, tracks: [] },
    lods: Array.isArray(raw.lods) ? raw.lods : [],
    rigs: Array.isArray(raw.rigs) ? raw.rigs : [],
  });
  if (!validated.nodes.length) return null;
  return {
    id: typeof raw.id === "string" && /^[a-zA-Z0-9_-]{4,40}$/.test(raw.id) ? raw.id : newAssetId(),
    kind: "prefab",
    name: cleanText(raw.name, NAME_MAX, "Asset"),
    description: cleanText(raw.description, DESCRIPTION_MAX),
    tags: cleanTags(raw.tags),
    createdAt: now(raw.createdAt),
    updatedAt: now(raw.updatedAt),
    color: hex(raw.color, colorOf(validated.nodes)),
    thumbnail: cleanThumbnail(raw.thumbnail),
    nodes: validated.nodes.slice(0, NODE_CAP),
    groups: validated.groups.slice(0, MAX_GROUPS),
    lods: validated.lods.slice(0, MAX_LODS),
    rigs: validated.rigs.slice(0, MAX_RIGS),
  };
}

export function sanitizeAssets(value: unknown): PrefabAsset[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const assets: PrefabAsset[] = [];
  for (const item of value.slice(0, ASSET_LIMIT)) {
    const asset = sanitizeAsset(item);
    if (!asset || seen.has(asset.id)) continue;
    seen.add(asset.id);
    assets.push(asset);
  }
  return assets;
}

/** Snapshot selected nodes and the groups fully contained in that selection. */
export function assetFromScene(
  scene: SceneDoc,
  nodeIds: readonly string[],
  name: unknown,
  description?: unknown,
  tags?: unknown,
  thumbnail?: unknown,
): { asset?: PrefabAsset; error?: string } {
  const ids = new Set(nodeIds);
  const nodes = scene.nodes.filter((node) => ids.has(node.id)).map((node) => structuredClone(node));
  if (!nodes.length) return { error: "Select at least one mesh to save." };
  const selectedGroups = scene.groups
    .filter((group) => {
      const members = groupNodeIds(scene.groups, group.id);
      return members.length > 0 && members.every((id) => ids.has(id));
    })
    .map((group) => structuredClone(group));
  const keptGroups = new Set(selectedGroups.map((group) => group.id));
  const groups = selectedGroups.map((group) => {
    if (!group.parentId || keptGroups.has(group.parentId)) return group;
    return { id: group.id, name: group.name, nodeIds: group.nodeIds };
  });
  const lods = scene.lods
    .filter((lod) => lod.levels.every((level) => ids.has(level.nodeId)))
    .map((lod) => structuredClone(lod));
  const rigs = scene.rigs
    .filter((rig) => ids.has(rig.nodeId))
    .map((rig) => structuredClone(rig));
  const asset: PrefabAsset = {
    id: newAssetId(),
    kind: "prefab",
    name: cleanText(name, NAME_MAX, `${nodes[0].name} asset`),
    description: cleanText(description, DESCRIPTION_MAX),
    tags: cleanTags(tags),
    createdAt: Date.now(),
    updatedAt: Date.now(),
    color: colorOf(nodes),
    thumbnail: cleanThumbnail(thumbnail),
    nodes,
    groups,
    lods,
    rigs,
  };
  if (JSON.stringify(asset).length > ASSET_BYTES_LIMIT) {
    return { error: `That asset is too large for the local library (limit ${Math.round(ASSET_BYTES_LIMIT / 100_000) / 10} MB).` };
  }
  return { asset };
}

/** Place a prefab at a target base-center, preserving its internal layout. */
export function instantiateAsset(
  scene: SceneDoc,
  asset: PrefabAsset,
  position?: Vec3,
): { scene: SceneDoc; nodeIds: string[]; note: string; error?: string } {
  if (!asset.nodes.length) return { scene, nodeIds: [], note: "asset is empty", error: "Asset has no meshes." };
  if (scene.nodes.length + asset.nodes.length > NODE_CAP) {
    return { scene, nodeIds: [], note: "node cap reached", error: `Not enough room for ${asset.nodes.length} meshes (node cap ${NODE_CAP}).` };
  }
  if (scene.groups.length + asset.groups.length > MAX_GROUPS) {
    return {
      scene,
      nodeIds: [],
      note: "group cap reached",
      error: `Not enough room for this asset's groups (group cap ${MAX_GROUPS}).`,
    };
  }
  if (scene.lods.length + asset.lods.length > MAX_LODS) {
    return {
      scene,
      nodeIds: [],
      note: "LOD cap reached",
      error: `Not enough room for this asset's LOD sets (cap ${MAX_LODS}).`,
    };
  }
  if (scene.rigs.length + asset.rigs.length > MAX_RIGS) {
    return {
      scene,
      nodeIds: [],
      note: "Rig cap reached",
      error: `Not enough room for this asset's rigs (cap ${MAX_RIGS}).`,
    };
  }
  const target = position ?? [0, 0, 0];
  const boxes = asset.nodes.map((node) => nodeWorldBox(node));
  const minX = Math.min(...boxes.map((box) => box.min[0]));
  const maxX = Math.max(...boxes.map((box) => box.max[0]));
  const minY = Math.min(...boxes.map((box) => box.min[1]));
  const minZ = Math.min(...boxes.map((box) => box.min[2]));
  const maxZ = Math.max(...boxes.map((box) => box.max[2]));
  const offset: Vec3 = [target[0] - (minX + maxX) / 2, target[1] - minY, target[2] - (minZ + maxZ) / 2];

  const usedNodes = new Set(scene.nodes.map((node) => node.id));
  const usedGroups = new Set(scene.groups.map((group) => group.id));
  const nodeMap = new Map<string, string>();
  const nodes = asset.nodes.map((node) => {
    const id = newNodeId(usedNodes);
    nodeMap.set(node.id, id);
    return {
      ...structuredClone(node),
      id,
      position: [node.position[0] + offset[0], node.position[1] + offset[1], node.position[2] + offset[2]] as Vec3,
    };
  });
  const groupMap = new Map<string, string>();
  for (const group of asset.groups) groupMap.set(group.id, newGroupId(usedGroups));
  const mappedGroups = asset.groups.map((group) => ({
    ...structuredClone(group),
    id: groupMap.get(group.id)!,
    nodeIds: group.nodeIds.map((id) => nodeMap.get(id)).filter((id): id is string => Boolean(id)),
    ...(group.parentId && groupMap.has(group.parentId) ? { parentId: groupMap.get(group.parentId) } : {}),
  }));
  const parentIds = new Set(mappedGroups.map((group) => group.parentId).filter((id): id is string => Boolean(id)));
  const groups = mappedGroups.filter((group) => group.nodeIds.length > 0 || parentIds.has(group.id));
  const usedLods = new Set(scene.lods.map((lod) => lod.id));
  const lods = asset.lods.flatMap((lod) => {
    const levels = lod.levels.flatMap((level) => {
      const nodeId = nodeMap.get(level.nodeId);
      return nodeId ? [{ ...level, nodeId }] : [];
    });
    if (levels.length < 2) return [];
    return [{ ...structuredClone(lod), id: newLodId(usedLods), levels }];
  });
  const usedRigs = new Set(scene.rigs.map((rig) => rig.id));
  const rigs = asset.rigs.flatMap((rig) => {
    const nodeId = nodeMap.get(rig.nodeId);
    if (!nodeId) return [];
    return [{ ...structuredClone(rig), id: newRigId(usedRigs), nodeId }];
  });
  return {
    scene: { ...scene, nodes: [...scene.nodes, ...nodes], groups: [...scene.groups, ...groups], lods: [...scene.lods, ...lods], rigs: [...scene.rigs, ...rigs] },
    nodeIds: nodes.map((node) => node.id),
    note: `Placed “${asset.name}” (${nodes.length} mesh${nodes.length === 1 ? "" : "es"}).`,
  };
}

export function assetSummary(asset: PrefabAsset): AssetSummary {
  return {
    id: asset.id,
    name: asset.name,
    kind: asset.kind,
    description: asset.description,
    tags: asset.tags,
    nodes: asset.nodes.length,
    triangles: asset.nodes.reduce((sum, node) => sum + estimateTris(node), 0),
    color: asset.color,
    thumbnail: asset.thumbnail,
    updatedAt: asset.updatedAt,
  };
}

/** Apply an MCP asset-library tool. Kept pure so it can run server-side. */
export function applyAssetTool(
  scene: SceneDoc,
  assets: PrefabAsset[],
  tool: string,
  args: Record<string, unknown> = {},
): AssetToolResult {
  switch (tool) {
    case "meshwick_list_assets": {
      const tag = cleanText(args.tag, TAG_MAX);
      const list = tag ? assets.filter((asset) => asset.tags.includes(tag)) : assets;
      const lines = list.length
        ? list.map((asset) => {
            const extras = [asset.tags.length ? `tags=${asset.tags.join(",")}` : "", asset.description ? `— ${asset.description}` : ""].filter(Boolean).join(" ");
            return `${asset.id} — ${asset.name} — ${asset.nodes.length} meshes — ${assetSummary(asset).triangles} tris${extras ? ` ${extras}` : ""}`;
          })
        : [tag ? `No assets tagged “${tag}”.` : "The local asset library is empty. Save a selection with meshwick_save_asset or from the Meshwick Library panel."];
      return { scene, assets, note: lines.join("\n") };
    }
    case "meshwick_save_asset": {
      const name = cleanText(args.name, NAME_MAX);
      if (!name) return { scene, assets, note: "name is required", ok: false };
      if (assets.length >= ASSET_LIMIT) return { scene, assets, note: `asset library is full (${ASSET_LIMIT})`, ok: false };
      const ids = new Set<string>();
      if (typeof args.id === "string") ids.add(args.id);
      if (Array.isArray(args.ids)) {
        for (const id of args.ids) if (typeof id === "string") ids.add(id);
      }
      if (typeof args.group === "string") {
        const group = scene.groups.find((item) => item.id === args.group);
        if (!group) return { scene, assets, note: "group not found", ok: false };
        for (const id of groupNodeIds(scene.groups, group.id)) ids.add(id);
      }
      if (!ids.size) for (const node of scene.nodes) ids.add(node.id);
      if (!ids.size) return { scene, assets, note: "nothing to save", ok: false };
      const created = assetFromScene(scene, [...ids], name, args.description, args.tags, args.thumbnail);
      if (!created.asset) return { scene, assets, note: created.error ?? "could not save asset", ok: false };
      const next = [...assets, created.asset];
      if (assetLibraryBytes(next) > ASSET_BYTES_LIMIT) {
        return { scene, assets, note: "asset library is too large for the live MCP session", ok: false };
      }
      return {
        scene,
        assets: next,
        note: `Saved “${created.asset.name}” as asset ${created.asset.id} (${created.asset.nodes.length} meshes). Use meshwick_add_asset with this id.`,
        assetMutates: true,
      };
    }
    case "meshwick_add_asset": {
      const id = typeof args.id === "string" ? args.id : "";
      const asset = assets.find((item) => item.id === id);
      if (!asset) return { scene, assets, note: `asset ${id || "(missing id)"} not found`, ok: false };
      const target = vec3(args.position, -40, 40) ?? [0, 0, 0];
      const placed = instantiateAsset(scene, asset, target);
      if (placed.error) return { scene, assets, note: placed.error, ok: false };
      return { scene: placed.scene, assets, note: placed.note };
    }
    case "meshwick_delete_asset": {
      const id = typeof args.id === "string" ? args.id : "";
      const asset = assets.find((item) => item.id === id);
      if (!asset) return { scene, assets, note: `asset ${id || "(missing id)"} not found`, ok: false };
      return {
        scene,
        assets: assets.filter((item) => item.id !== id),
        note: `Deleted “${asset.name}” (${asset.id}) from the local library.`,
        assetMutates: true,
      };
    }
    default:
      return { scene, assets, note: `unknown asset tool ${tool}`, ok: false };
  }
}
