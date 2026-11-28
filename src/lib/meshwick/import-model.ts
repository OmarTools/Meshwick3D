import { Box3, BufferGeometry, Color, Float32BufferAttribute, Group, Material, Matrix3, Matrix4, Mesh, Vector3 } from "three";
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

export type MergedModel = {
  geometry: BufferGeometry;
  /** One base material per slot, in the same traversal order as materialSlots. */
  materials: Material[];
};

/**
 * Flatten an imported GLB/OBJ hierarchy into one non-indexed geometry whose
 * groups map onto the model's material slots, expressed in the node's local
 * frame. Imports are normalised to the same base-centred origin as built-in
 * meshes, so these positions already match a rig's bind space.
 */
export function mergeModelGeometry(root: Group): MergedModel {
  root.updateMatrixWorld(true);
  const toLocal = new Matrix4().copy(root.matrixWorld).invert();
  const relative = new Matrix4();
  const normalMatrix = new Matrix3();
  const point = new Vector3();
  const normal = new Vector3();

  const materials: Material[] = [];
  const slotOf = new Map<Material, number>();
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const groups: Array<{ start: number; count: number; materialIndex: number }> = [];
  let vertices = 0;

  const pushRun = (materialIndex: number, start: number) => {
    const count = vertices - start;
    if (count <= 0) return;
    const last = groups[groups.length - 1];
    if (last && last.materialIndex === materialIndex && last.start + last.count === start) {
      last.count += count;
      return;
    }
    groups.push({ start, count, materialIndex });
  };

  const meshes: Mesh[] = [];
  root.traverse((child) => {
    const mesh = child as Mesh;
    if (mesh.isMesh) meshes.push(mesh);
  });

  for (const mesh of meshes) {
    const source = mesh.geometry;
    const position = source.getAttribute("position");
    if (!position || position.count < 3) continue;
    const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const indices = list.map((material) => {
      let index = slotOf.get(material);
      if (index === undefined) {
        index = materials.length;
        materials.push(material);
        slotOf.set(material, index);
      }
      return index;
    });

    relative.copy(toLocal).multiply(mesh.matrixWorld);
    normalMatrix.getNormalMatrix(relative);

    const index = source.index;
    const total = index ? index.count : position.count;
    const uv = source.getAttribute("uv");
    const sourceNormal = source.getAttribute("normal");
    const ranges = source.groups.length
      ? source.groups
      : [{ start: 0, count: total, materialIndex: 0 }];
    for (const range of ranges) {
      const slot = indices[range.materialIndex ?? 0] ?? indices[0];
      if (slot === undefined) continue;
      const start = vertices;
      const end = Math.min(range.start + range.count, total);
      for (let cursor = range.start; cursor + 2 < end; cursor += 3) {
        for (let corner = 0; corner < 3; corner += 1) {
          const vertex = index ? index.getX(cursor + corner) : cursor + corner;
          point.fromBufferAttribute(position, vertex).applyMatrix4(relative);
          positions.push(point.x, point.y, point.z);
          if (sourceNormal) {
            normal.fromBufferAttribute(sourceNormal, vertex).applyMatrix3(normalMatrix);
            if (normal.lengthSq() > 0) normal.normalize();
            else normal.set(0, 1, 0);
          } else {
            normal.set(0, 1, 0);
          }
          normals.push(normal.x, normal.y, normal.z);
          if (uv) uvs.push(uv.getX(vertex), uv.getY(vertex));
          else uvs.push(0, 0);
          vertices += 1;
        }
      }
      pushRun(slot, start);
    }
  }

  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new Float32BufferAttribute(normals, 3));
  geometry.setAttribute("uv", new Float32BufferAttribute(uvs, 2));
  for (const group of groups) geometry.addGroup(group.start, group.count, group.materialIndex);
  return { geometry, materials };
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
