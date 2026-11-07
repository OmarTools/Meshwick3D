import { GLTFExporter } from "three/examples/jsm/exporters/GLTFExporter.js";
import { OBJExporter } from "three/examples/jsm/exporters/OBJExporter.js";
import { STLExporter } from "three/examples/jsm/exporters/STLExporter.js";
import { clone as cloneSkeleton } from "three/examples/jsm/utils/SkeletonUtils.js";
import * as THREE from "three";
import type { AnimationDoc, Vec3 } from "@/lib/kiln/types";

let root: THREE.Object3D | null = null;

export function setExportRoot(object: THREE.Object3D | null) {
  root = object;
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
  return slug || "kiln";
}

/** Clone only the selected node groups and strip editor-only helpers before export. */
function exportRootFor(onlyIds?: readonly string[] | null): THREE.Object3D | null {
  if (!root) return null;
  const ids = onlyIds?.length ? new Set(onlyIds) : null;
  // Whole-scene exports mirror what is on screen: hidden nodes stay out. An
  // explicit selection still exports, even when the node is hidden.
  const selected = ids
    ? root.children.filter((child) => ids.has(child.userData.kilnId as string))
    : root.children.filter((child) => child.visible);
  if (!selected.length) return null;
  const wrapper = new THREE.Group();
  wrapper.name = "Kiln selection";
  for (const child of selected) {
    const copy = cloneSkeleton(child);
    // Selection is an explicit export request, so hidden nodes still go out;
    // whole-scene exports only carry what is visible.
    copy.visible = ids ? true : child.visible;
    wrapper.add(copy);
  }
  const helpers: THREE.Object3D[] = [];
  wrapper.traverse((child) => {
    if (child.userData.kilnHelper) helpers.push(child);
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

function animationClip(animation: AnimationDoc | null | undefined, onlyIds?: readonly string[] | null): THREE.AnimationClip | null {
  if (!animation?.tracks.length) return null;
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
  if (!tracks.length) return null;
  return new THREE.AnimationClip("Kiln action", animation.duration, tracks);
}

export function exportGlb(filename: string, onlyIds?: readonly string[] | null, animation?: AnimationDoc | null) {
  const exportRoot = exportRootFor(onlyIds);
  if (!exportRoot) return;
  const swaps = bakeShaders(exportRoot);
  const exporter = new GLTFExporter();
  const clip = animationClip(animation, onlyIds);
  exporter.parse(
    exportRoot,
    (result) => {
      restore(swaps);
      if (result instanceof ArrayBuffer) download(new Blob([result], { type: "model/gltf-binary" }), filename);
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
