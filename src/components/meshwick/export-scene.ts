import { GLTFExporter } from "three/examples/jsm/exporters/GLTFExporter.js";
import { OBJExporter } from "three/examples/jsm/exporters/OBJExporter.js";
import { STLExporter } from "three/examples/jsm/exporters/STLExporter.js";
import { clone as cloneSkeleton } from "three/examples/jsm/utils/SkeletonUtils.js";
import * as THREE from "three";
import { rigBoneObjectName } from "@/lib/meshwick/rigging";
import type { AnimationDoc, SceneRig, Vec3 } from "@/lib/meshwick/types";

let root: THREE.Object3D | null = null;

export function setExportRoot(object: THREE.Object3D | null) {
  root = object;
}

export function getViewportRoot(): THREE.Object3D | null {
  return root;
}

function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

export function slugName(name: string): string {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return slug || "meshwick";
}

/**
 * SkeletonHelper cannot be cloned: its Object3D.clone() calls the SkeletonHelper
 * constructor without the armature root and throws. Detach editor helpers while
 * cloning, then put the live viewport objects back exactly where they were.
 */
function cloneWithoutHelpers(source: THREE.Object3D): THREE.Object3D {
  const detached: Array<{ child: THREE.Object3D; parent: THREE.Object3D; index: number }> = [];
  source.traverse((child) => {
    if (!child.userData.meshwickHelper || !child.parent) return;
    detached.push({ child, parent: child.parent, index: child.parent.children.indexOf(child) });
  });
  for (const item of detached) item.parent.remove(item.child);
  try {
    return cloneSkeleton(source);
  } finally {
    for (const item of detached.sort((a, b) => a.index - b.index)) {
      item.parent.children.splice(Math.min(item.index, item.parent.children.length), 0, item.child);
      item.child.parent = item.parent;
    }
  }
}

/** Clone only the selected node groups and strip editor-only helpers before export. */
function exportRootFor(onlyIds?: readonly string[] | null, includeLods = false): THREE.Object3D | null {
  if (!root) return null;
  const ids = onlyIds?.length ? new Set(onlyIds) : null;
  const lodSets = new Map<string, THREE.Object3D[]>();
  for (const child of root.children) {
    const lodId = (child.userData.meshwickLod as { id?: unknown } | undefined)?.id;
    if (typeof lodId !== "string") continue;
    const set = lodSets.get(lodId) ?? [];
    set.push(child);
    lodSets.set(lodId, set);
  }
  const selectedLodIds = new Set<string>();
  if (ids) {
    for (const child of root.children) {
      const lodId = (child.userData.meshwickLod as { id?: unknown } | undefined)?.id;
      if (typeof lodId === "string" && ids.has(child.userData.meshwickId as string)) selectedLodIds.add(lodId);
    }
  }
  // Whole-scene exports mirror what is on screen: hidden nodes stay out. An
  // explicit selection still exports, even when the node is hidden. GLB keeps
  // every level of an included LOD set; other formats only carry the active one.
  const selected = root.children.filter((child) => {
    const lodId = (child.userData.meshwickLod as { id?: unknown } | undefined)?.id;
    if (ids) {
      if (ids.has(child.userData.meshwickId as string)) return true;
      return includeLods && typeof lodId === "string" && selectedLodIds.has(lodId);
    }
    if (child.visible) return true;
    return includeLods && typeof lodId === "string" && (lodSets.get(lodId) ?? []).some((item) => item.visible);
  });
  if (!selected.length) return null;
  const wrapper = new THREE.Group();
  wrapper.name = "Meshwick selection";
  for (const child of selected) {
    const copy = cloneWithoutHelpers(child);
    // Selection is an explicit export request, so hidden nodes still go out;
    // whole-scene exports only carry what is visible. LOD levels are off-scene
    // later, so keep their runtime visibility from suppressing the clone.
    copy.visible = ids || (includeLods && Boolean(child.userData.meshwickLod)) ? true : child.visible;
    wrapper.add(copy);
  }
  const helpers: THREE.Object3D[] = [];
  wrapper.traverse((child) => {
    if (child.userData.meshwickHelper) helpers.push(child);
  });
  for (const helper of helpers) helper.parent?.remove(helper);
  return wrapper;
}

function bakeShaders(exportRoot: THREE.Object3D): Array<{ mesh: THREE.Mesh; prev: THREE.Material | THREE.Material[] }> {
  const swaps: Array<{ mesh: THREE.Mesh; prev: THREE.Material | THREE.Material[] }> = [];
  exportRoot.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || !mesh.visible) return;
    const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    if (!list.some((mat) => mat instanceof THREE.ShaderMaterial)) return;
    const next = list.map((mat) => {
      if (!(mat instanceof THREE.ShaderMaterial)) return mat;
      const color = mat.uniforms?.uColor?.value as THREE.Color | undefined;
      const opacity = typeof mat.uniforms?.uOpacity?.value === "number" ? mat.uniforms.uOpacity.value : 1;
      return new THREE.MeshStandardMaterial({
        color: color ? color.clone() : new THREE.Color("#d2c1ab"),
        roughness: 0.62,
        metalness: 0.04,
        opacity,
        transparent: opacity < 0.995,
      });
    });
    swaps.push({ mesh, prev: mesh.material });
    mesh.material = Array.isArray(mesh.material) ? next : next[0];
  });
  return swaps;
}

function restore(swaps: Array<{ mesh: THREE.Mesh; prev: THREE.Material | THREE.Material[] }>) {
  for (const swap of swaps) {
    const baked = Array.isArray(swap.mesh.material) ? swap.mesh.material : [swap.mesh.material];
    const prev = Array.isArray(swap.prev) ? swap.prev : [swap.prev];
    swap.mesh.material = swap.prev;
    for (const mat of baked) {
      if (!prev.includes(mat)) mat.dispose();
    }
  }
}

function animationClip(
  animation: AnimationDoc | null | undefined,
  onlyIds?: readonly string[] | null,
  rigs: readonly SceneRig[] = [],
): THREE.AnimationClip | null {
  if (!animation) return null;
  const ids = onlyIds?.length ? new Set(onlyIds) : null;
  const tracks: THREE.KeyframeTrack[] = [];
  for (const track of animation.tracks) {
    if (ids && !ids.has(track.nodeId)) continue;
    if (track.property === "color" || track.property === "opacity") continue;
    const times = track.keys.map((key) => key.t);
    if (!times.length) continue;
    if (track.property === "rotation") {
      const values: number[] = [];
      for (const key of track.keys) {
        const [x, y, z] = key.value as Vec3;
        const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(x * Math.PI / 180, y * Math.PI / 180, z * Math.PI / 180, "XYZ"));
        values.push(q.x, q.y, q.z, q.w);
      }
      tracks.push(new THREE.QuaternionKeyframeTrack(`${track.nodeId}.quaternion`, times, values));
      continue;
    }
    const values = track.keys.flatMap((key) => key.value as Vec3);
    tracks.push(new THREE.VectorKeyframeTrack(`${track.nodeId}.${track.property}`, times, values));
  }
  for (const rig of rigs) {
    if (ids && !ids.has(rig.nodeId)) continue;
    if (!rig.keys.length) continue;
    for (const bone of rig.bones) {
      const times = rig.keys.map((key) => key.t);
      const values: number[] = [];
      for (const key of rig.keys) {
        const [x, y, z] = key.pose[bone.id] ?? bone.rotation;
        const q = new THREE.Quaternion().setFromEuler(
          new THREE.Euler(x * Math.PI / 180, y * Math.PI / 180, z * Math.PI / 180, "XYZ"),
        );
        values.push(q.x, q.y, q.z, q.w);
      }
      tracks.push(new THREE.QuaternionKeyframeTrack(`${rigBoneObjectName(rig, bone)}.quaternion`, times, values));
    }
  }
  if (!tracks.length) return null;
  return new THREE.AnimationClip("Meshwick action", animation.duration, tracks);
}

/**
 * GLTFExporter has no extension hook, so patch a finished GLB. Every LOD node
 * carries its set id in extras; the high node receives the MSFT_lod chain and
 * lower nodes leave the scene roots so clients without the extension load high only.
 */
function addLodExtension(buffer: ArrayBuffer): ArrayBuffer {
  try {
    const view = new DataView(buffer);
    if (view.getUint32(0, true) !== 0x46546c67 || view.getUint32(16, true) !== 0x4e4f534a) return buffer;
    const jsonLength = view.getUint32(12, true);
    const text = new TextDecoder().decode(new Uint8Array(buffer, 20, jsonLength)).trimEnd();
    const json = JSON.parse(text) as {
      scene?: number;
      scenes?: Array<{ nodes?: number[] }>;
      nodes?: Array<{ extensions?: Record<string, unknown>; extras?: Record<string, unknown> }>;
      extensionsUsed?: string[];
    };
    const scene = json.scenes?.[typeof json.scene === "number" ? json.scene : 0];
    const nodes = json.nodes ?? [];
    if (!scene || !nodes.length) return buffer;
    const sets = new Map<string, Array<{ index: number; node: (typeof nodes)[number]; level: number; distance: number }>>();
    nodes.forEach((node, index) => {
      const lod = node.extras?.meshwickLod as { id?: unknown; level?: unknown; distance?: unknown } | undefined;
      if (!lod || typeof lod.id !== "string") return;
      const set = sets.get(lod.id) ?? [];
      set.push({
        index,
        node,
        level: typeof lod.level === "number" ? lod.level : set.length,
        distance: typeof lod.distance === "number" ? lod.distance : 0,
      });
      sets.set(lod.id, set);
    });
    const lowerRoots = new Set<number>();
    let changed = false;
    for (const levels of sets.values()) {
      levels.sort((a, b) => a.level - b.level);
      const high = levels.find((level) => level.level === 0);
      const lower = levels.filter((level) => level.level > 0);
      if (!high || !lower.length) continue;
      high.node.extensions = {
        ...(high.node.extensions ?? {}),
        MSFT_lod: { ids: lower.map((level) => level.index) },
      };
      high.node.extras = {
        ...(high.node.extras ?? {}),
        meshwickLodDistances: levels.map((level) => level.distance),
      };
      for (const level of lower) lowerRoots.add(level.index);
      changed = true;
    }
    if (!changed) return buffer;
    scene.nodes = (scene.nodes ?? []).filter((index) => !lowerRoots.has(index));
    json.extensionsUsed = [...new Set([...(json.extensionsUsed ?? []), "MSFT_lod"])];
    const encoded = new TextEncoder().encode(JSON.stringify(json));
    const paddedLength = Math.ceil(encoded.length / 4) * 4;
    const binStart = 20 + jsonLength;
    const tailLength = buffer.byteLength - binStart;
    const total = 20 + paddedLength + tailLength;
    const out = new Uint8Array(total);
    const head = new DataView(out.buffer);
    head.setUint32(0, 0x46546c67, true);
    head.setUint32(4, 2, true);
    head.setUint32(8, total, true);
    head.setUint32(12, paddedLength, true);
    head.setUint32(16, 0x4e4f534a, true);
    out.set(encoded, 20);
    out.fill(0x20, 20 + encoded.length, 20 + paddedLength);
    out.set(new Uint8Array(buffer, binStart), 20 + paddedLength);
    return out.buffer;
  } catch {
    return buffer;
  }
}

export function exportGlb(
  filename: string,
  onlyIds?: readonly string[] | null,
  animation?: AnimationDoc | null,
  rigs: readonly SceneRig[] = [],
) {
  const exportRoot = exportRootFor(onlyIds, true);
  if (!exportRoot) return;
  const exportedIds = exportRoot.children.map((child) => child.userData.meshwickId as string).filter(Boolean);
  const swaps = bakeShaders(exportRoot);
  const exporter = new GLTFExporter();
  const clip = animationClip(animation, exportedIds, rigs);
  exporter.parse(
    exportRoot,
    (result) => {
      restore(swaps);
      if (result instanceof ArrayBuffer) {
        download(new Blob([addLodExtension(result)], { type: "model/gltf-binary" }), filename);
      }
    },
    () => restore(swaps),
    clip ? { binary: true, animations: [clip] } : { binary: true },
  );
}

export function exportStl(filename: string, onlyIds?: readonly string[] | null) {
  const exportRoot = exportRootFor(onlyIds);
  if (!exportRoot) return;
  const data = new STLExporter().parse(exportRoot, { binary: true });
  if (data instanceof DataView) {
    const bytes = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
    download(new Blob([bytes], { type: "model/stl" }), filename);
  }
}

export function exportObj(filename: string, onlyIds?: readonly string[] | null) {
  const exportRoot = exportRootFor(onlyIds);
  if (!exportRoot) return;
  const data = new OBJExporter().parse(exportRoot);
  download(new Blob([data], { type: "text/plain" }), filename);
}

export function exportJson(filename: string, scene: unknown) {
  download(new Blob([JSON.stringify(scene, null, 2)], { type: "application/json" }), filename);
}
