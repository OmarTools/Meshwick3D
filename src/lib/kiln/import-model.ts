import { Box3, Color, Group, Mesh, Vector3 } from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { OBJLoader } from "three/examples/jsm/loaders/OBJLoader.js";
import { clone as cloneSkeleton } from "three/examples/jsm/utils/SkeletonUtils.js";
import { MAX_MODEL_SLOTS, type ImportedModel, type ModelFormat, type ModelMaterialSlot, type Vec3 } from "./types";

/** Embedded assets travel with project JSON, so keep the per-file budget modest. */
export const MAX_MODEL_FILE_BYTES = 8 * 1024 * 1024;

export type LoadedModel = {
  root: Group;
  size: Vec3;
  triangles: number;
  materialSlots: ModelMaterialSlot[];
};

const cache = new Map<string, Promise<LoadedModel>>();

function formatOf(name: string): ModelFormat | null {
  const lower = name.toLowerCase();
  if (lower.endsWith(".glb")) return "glb";
  if (lower.endsWith(".obj")) return "obj";
  return null;
}

function dataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => (typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("Could not read that file.")));
    reader.onerror = () => reject(new Error("Could not read that file."));
    reader.readAsDataURL(file);
  });
}

function countTriangles(object: Group): number {
  let total = 0;
  object.traverse((child) => {
    const mesh = child as Mesh;
    if (!mesh.isMesh) return;
    const geometry = mesh.geometry;
    const count = geometry.index ? geometry.index.count : geometry.attributes.position?.count ?? 0;
    total += Math.floor(count / 3);
  });
  return total;
}

function collectMaterialSlots(root: Group): ModelMaterialSlot[] {
  const seen = new Set<Mesh["material"]>();
  const slots: ModelMaterialSlot[] = [];
  root.traverse((child) => {
    if (slots.length >= MAX_MODEL_SLOTS) return;
    const mesh = child as Mesh;
    if (!mesh.isMesh) return;
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const material of materials) {
      if (!material || seen.has(material)) continue;
      seen.add(material);
      const color = "color" in material && (material as { color?: Color }).color instanceof Color
        ? `#${(material as { color: Color }).color.getHexString()}`
        : "#d2c1ab";
      slots.push({
        id: `slot-${slots.length}`,
        name: material.name?.trim().slice(0, 80) || `Material ${slots.length + 1}`,
        color,
      });
      if (slots.length >= MAX_MODEL_SLOTS) break;
    }
  });
  return slots;
}

async function parse(source: string, format: ModelFormat): Promise<LoadedModel> {
  const response = await fetch(source);
  if (!response.ok) throw new Error("Could not read the model data.");
  let object: Group;
  try {
    if (format === "obj") {
      object = new OBJLoader().parse(await response.text());
    } else {
      const buffer = await response.arrayBuffer();
      const gltf = await new Promise<{ scene: Group }>((resolve, reject) => {
        new GLTFLoader().parse(buffer, "", (value) => resolve(value), reject);
      });
      object = gltf.scene;
    }
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    if (/draco/i.test(reason)) throw new Error("This GLB uses Draco compression, which is not supported yet. Re-export it without Draco.");
    if (/ktx2|basis/i.test(reason)) throw new Error("This GLB uses KTX2 textures, which are not supported yet. Re-export it with PNG or JPEG textures.");
    throw new Error(`Could not parse the model: ${reason}`);
  }

  object.updateMatrixWorld(true);
  const box = new Box3().setFromObject(object);
  if (box.isEmpty()) throw new Error("That file contains no visible geometry.");
  const size = box.getSize(new Vector3());
  if (!Number.isFinite(size.x) || !Number.isFinite(size.y) || !Number.isFinite(size.z)) {
    throw new Error("That model has invalid dimensions.");
  }
  const center = box.getCenter(new Vector3());

  // Meshwick's node origin is the centre of the footprint at ground level.
  object.position.x -= center.x;
  object.position.y -= box.min.y;
  object.position.z -= center.z;
  object.updateMatrixWorld(true);

  const root = new Group();
  root.add(object);
  root.traverse((child) => {
    const mesh = child as Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
  });

  return {
    root,
    size: [size.x, size.y, size.z],
    triangles: countTriangles(root),
    materialSlots: collectMaterialSlots(root),
  };
}

export function loadModelSource(source: string, format: ModelFormat): Promise<LoadedModel> {
  const key = `${format}:${source}`;
  let pending = cache.get(key);
  if (!pending) {
    pending = parse(source, format).catch((error) => {
      cache.delete(key);
      throw error;
    });
    cache.set(key, pending);
  }
  return pending;
}

export function cloneModel(root: Group): Group {
  return cloneSkeleton(root) as Group;
}

export async function readModelFile(file: File): Promise<ImportedModel> {
  const format = formatOf(file.name);
  if (!format) throw new Error("Choose a .glb or .obj file.");
  if (file.size > MAX_MODEL_FILE_BYTES) {
    throw new Error(`That model is ${(file.size / 1024 / 1024).toFixed(1)} MB. The import limit is 8 MB.`);
  }
  if (file.size === 0) throw new Error("That file is empty.");
  const source = await dataUrl(file);
  const loaded = await loadModelSource(source, format);
  const name = file.name.replace(/\.(glb|obj)$/i, "").trim().slice(0, 80) || "model";
  return {
    name,
    format,
    source,
    size: loaded.size,
    triangles: loaded.triangles,
    materialSlots: loaded.materialSlots,
  };
}
