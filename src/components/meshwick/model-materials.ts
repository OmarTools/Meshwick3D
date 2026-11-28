import * as THREE from "three";
import { createGameMaterial, retint } from "./game-shader";
import { textureFor } from "./textures";
import type { MaterialSpec, ModelMaterialSlot } from "@/lib/meshwick/types";

/** Build the override material for one imported material slot. */
export function createModelSlotMaterial(
  spec: MaterialSpec,
  name: string,
  originalSide: THREE.Side = THREE.FrontSide,
): THREE.Material {
  let material: THREE.Material;
  if (spec.shader !== "lit") {
    const shader = createGameMaterial(spec.shader);
    retint(shader, spec.shader, spec.color, spec.accent, spec.opacity);
    material = shader;
  } else {
    const map = spec.texture !== "none" ? textureFor(spec.texture, spec.textureScale) : null;
    material = new THREE.MeshStandardMaterial({
      color: map ? "#ffffff" : spec.color,
      map: map ?? undefined,
      metalness: spec.metalness,
      roughness: spec.roughness,
      emissive: spec.emissive,
      emissiveIntensity: spec.emissiveIntensity,
      wireframe: spec.wireframe,
      transparent: spec.opacity < 0.995,
      opacity: spec.opacity,
      side: spec.opacity < 0.995 ? THREE.DoubleSide : originalSide,
    });
  }
  material.name = name;
  return material;
}

/**
 * Resolve a merged imported model's base materials into one material per slot,
 * keeping untouched slots on their source material. Created overrides are
 * returned so the caller can dispose them.
 */
export function modelSlotMaterials(
  base: readonly THREE.Material[],
  slots: readonly ModelMaterialSlot[],
): { materials: THREE.Material[]; created: THREE.Material[] } {
  const created: THREE.Material[] = [];
  const materials = base.map((original, index) => {
    const slot = slots[index];
    if (!slot?.override) return original;
    const material = createModelSlotMaterial(slot.override, slot.name, original.side);
    created.push(material);
    return material;
  });
  return { materials, created };
}
