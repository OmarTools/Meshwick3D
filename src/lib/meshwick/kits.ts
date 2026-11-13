import type { Role } from "./materials";
import type { KitId, MaterialSpec, Vec3 } from "./types";

export type GeoKind = "box" | "sphere" | "cylinder" | "cone" | "torus" | "icosa" | "lathe";

export type Part = {
  geo: GeoKind;
  args: number[];
  position: Vec3;
  rotation: Vec3;
  scale?: Vec3;
  role: Role;
  lathe?: string;
};

const box = (w: number, h: number, d: number, x: number, y: number, z: number, role: Role, rot?: Vec3): Part => ({
  geo: "box",
  args: [w, h, d],
  position: [x, y, z],
  rotation: rot ?? [0, 0, 0],
  role,
});

const cyl = (
  rt: number,
  rb: number,
  h: number,
  x: number,
  y: number,
  z: number,
  role: Role,
  rot?: Vec3,
  seg = 12,
): Part => ({
  geo: "cylinder",
  args: [rt, rb, h, seg],
  position: [x, y, z],
  rotation: rot ?? [0, 0, 0],
  role,
});

const sph = (r: number, x: number, y: number, z: number, role: Role, scale?: Vec3): Part => ({
  geo: "sphere",
  args: [r, 16, 12],
  position: [x, y, z],
  rotation: [0, 0, 0],
  scale,
  role,
});

const cone = (r: number, h: number, x: number, y: number, z: number, role: Role, seg = 10): Part => ({
  geo: "cone",
  args: [r, h, seg],
  position: [x, y, z],
  rotation: [0, 0, 0],
  role,
});

const ico = (r: number, x: number, y: number, z: number, role: Role, scale?: Vec3): Part => ({
  geo: "icosa",
  args: [r, 0],
  position: [x, y, z],
  rotation: [0, 0, 0],
  scale,
  role,
});

const tor = (r: number, tube: number, x: number, y: number, z: number, role: Role, rot?: Vec3, arc = Math.PI * 2): Part => ({
  geo: "torus",
  args: [r, tube, 8, 20, arc],
  position: [x, y, z],
  rotation: rot ?? [0, 0, 0],
  role,
});

const KITS: Record<KitId, Part[]> = {
  tree: [
    cyl(0.11, 0.16, 0.85, 0, 0.42, 0, "accent", undefined, 7),
    sph(0.46, 0, 1.12, 0, "body", [1.15, 0.86, 1.15]),
    sph(0.3, 0.28, 1.36, 0.06, "body"),
    sph(0.26, -0.24, 1.3, -0.05, "dark"),
  ],
  rock: [
    ico(0.5, 0, 0.28, 0, "body", [1.3, 0.72, 1.05]),
    ico(0.24, 0.4, 0.15, 0.16, "dark", [1.1, 0.62, 0.9]),
    ico(0.16, -0.32, 0.1, 0.2, "dark"),
  ],
  crate: [
    box(0.82, 0.56, 0.82, 0, 0.28, 0, "body"),
    box(0.88, 0.07, 0.08, 0, 0.46, 0.4, "dark"),
    box(0.88, 0.07, 0.08, 0, 0.46, -0.4, "dark"),
    box(0.08, 0.07, 0.88, 0.4, 0.46, 0, "dark"),
    box(0.08, 0.07, 0.88, -0.4, 0.46, 0, "dark"),
    box(0.86, 0.06, 0.86, 0, 0.6, 0, "accent"),
  ],
  barrel: [
    cyl(0.36, 0.36, 0.78, 0, 0.39, 0, "body", undefined, 16),
    tor(0.37, 0.028, 0, 0.22, 0, "metal", [90, 0, 0]),
    tor(0.37, 0.028, 0, 0.58, 0, "metal", [90, 0, 0]),
    cyl(0.07, 0.07, 0.08, 0, 0.82, 0, "dark", undefined, 8),
  ],
  lantern: [
    cyl(0.045, 0.055, 0.08, 0, 0.04, 0, "metal", undefined, 8),
    cyl(0.012, 0.012, 0.34, -0.075, 0.25, -0.075, "metal", undefined, 5),
    cyl(0.012, 0.012, 0.34, 0.075, 0.25, -0.075, "metal", undefined, 5),
    cyl(0.012, 0.012, 0.34, -0.075, 0.25, 0.075, "metal", undefined, 5),
    cyl(0.012, 0.012, 0.34, 0.075, 0.25, 0.075, "metal", undefined, 5),
    cone(0.055, 0.18, 0, 0.28, 0, "flame", 8),
    box(0.2, 0.03, 0.2, 0, 0.43, 0, "metal"),
    cone(0.15, 0.14, 0, 0.515, 0, "metal", 4),
    tor(0.045, 0.012, 0, 0.62, 0, "metal"),
  ],
  well: [
    cyl(0.62, 0.7, 0.5, 0, 0.25, 0, "body", undefined, 16),
    tor(0.68, 0.05, 0, 0.5, 0, "dark", [90, 0, 0]),
    cyl(0.055, 0.055, 0.9, -0.55, 0.72, 0, "dark", undefined, 8),
    cyl(0.055, 0.055, 0.9, 0.55, 0.72, 0, "dark", undefined, 8),
    box(1.28, 0.08, 0.08, 0, 1.18, 0, "dark"),
    cyl(0.12, 0.1, 0.16, 0, 0.74, 0, "accent", undefined, 10),
    box(0.02, 0.4, 0.02, 0, 0.98, 0, "dark"),
  ],
  fence: [
    cyl(0.055, 0.055, 0.95, -0.72, 0.48, 0, "body", undefined, 6),
    cyl(0.055, 0.055, 0.95, 0.72, 0.48, 0, "body", undefined, 6),
    box(1.55, 0.07, 0.06, 0, 0.64, 0, "dark"),
    box(1.55, 0.07, 0.06, 0, 0.32, 0, "dark"),
  ],
  stairs: [
    box(1.2, 0.14, 0.34, 0, 0.07, -0.48, "body"),
    box(1.2, 0.14, 0.34, 0, 0.21, -0.16, "body"),
    box(1.2, 0.14, 0.34, 0, 0.35, 0.16, "dark"),
    box(1.2, 0.14, 0.34, 0, 0.49, 0.48, "body"),
  ],
  arch: [
    box(2.2, 0.12, 0.72, 0, 0.06, 0, "dark"),
    cyl(0.14, 0.16, 1.25, -0.85, 0.745, 0, "body", undefined, 10),
    cyl(0.14, 0.16, 1.25, 0.85, 0.745, 0, "body", undefined, 10),
    tor(0.85, 0.13, 0, 1.37, 0, "body", [0, 0, 0], Math.PI),
    box(0.2, 0.18, 0.3, 0, 2.22, 0, "accent"),
  ],
  column: [
    box(0.52, 0.12, 0.52, 0, 0.06, 0, "dark"),
    cyl(0.16, 0.18, 1.2, 0, 0.72, 0, "body", undefined, 12),
    box(0.46, 0.12, 0.46, 0, 1.38, 0, "accent"),
  ],
  chest: [
    box(0.86, 0.36, 0.5, 0, 0.18, 0, "body"),
    box(0.9, 0.16, 0.52, 0, 0.44, -0.02, "dark", [-20, 0, 0]),
    box(0.08, 0.1, 0.05, 0, 0.28, 0.26, "metal"),
  ],
  campfire: [
    ico(0.14, 0.32, 0.08, 0.08, "dark", [1, 0.55, 1]),
    ico(0.12, -0.28, 0.07, 0.14, "dark", [1, 0.5, 1]),
    ico(0.12, 0.02, 0.07, -0.28, "accent", [1.1, 0.5, 1]),
    ico(0.1, -0.06, 0.06, 0.28, "dark"),
    cyl(0.055, 0.07, 0.7, 0, 0.08, 0, "body", [8, 24, 90], 6),
    cyl(0.05, 0.065, 0.62, 0, 0.12, 0.02, "dark", [78, -36, 90], 6),
    cone(0.16, 0.4, 0, 0.38, 0, "flame", 8),
    cone(0.07, 0.22, 0, 0.44, 0, "flame", 6),
  ],
  pot: [
    {
      geo: "lathe",
      args: [],
      lathe: "bowl",
      position: [0, 0, 0],
      rotation: [0, 0, 0],
      scale: [1.2, 1.05, 1.2],
      role: "body",
    },
  ],
  cart: [
    box(1.1, 0.14, 0.62, 0, 0.4, 0.05, "body"),
    box(1.1, 0.26, 0.05, 0, 0.58, 0.36, "dark"),
    box(1.1, 0.26, 0.05, 0, 0.58, -0.26, "dark"),
    box(0.05, 0.26, 0.62, -0.54, 0.58, 0.05, "dark"),
    cyl(0.24, 0.24, 0.08, -0.48, 0.24, 0.28, "metal", [0, 0, 90], 14),
    cyl(0.24, 0.24, 0.08, 0.48, 0.24, 0.28, "metal", [0, 0, 90], 14),
    cyl(0.24, 0.24, 0.08, -0.48, 0.24, -0.2, "metal", [0, 0, 90], 14),
    cyl(0.24, 0.24, 0.08, 0.48, 0.24, -0.2, "metal", [0, 0, 90], 14),
    cyl(0.035, 0.035, 0.85, -0.18, 0.48, 0.7, "accent", [90, 0, 0], 6),
    cyl(0.035, 0.035, 0.85, 0.18, 0.48, 0.7, "accent", [90, 0, 0], 6),
  ],
  tent: [
    cone(0.95, 1.05, 0, 0.52, 0, "body", 8),
    box(0.28, 0.42, 0.05, 0, 0.24, 0.52, "dark"),
    cyl(0.025, 0.025, 1.05, 0, 0.52, 0, "accent", undefined, 5),
  ],
  shield: [
    cyl(0.42, 0.42, 0.07, 0, 0.48, 0, "body", [0, 0, 90], 20),
    sph(0.09, 0, 0.48, 0.08, "metal"),
    box(0.08, 0.22, 0.06, 0, 0.48, -0.08, "accent"),
  ],
  anvil: [
    box(0.46, 0.14, 0.28, 0, 0.07, 0, "dark"),
    cyl(0.1, 0.14, 0.16, 0, 0.2, 0, "metal", undefined, 8),
    box(0.64, 0.16, 0.24, 0.02, 0.36, 0, "body"),
    cyl(0.07, 0.035, 0.32, 0.46, 0.36, 0, "metal", [0, 0, 78], 8),
  ],
  sword: [
    sph(0.055, 0, 0.055, 0, "metal"),
    cyl(0.04, 0.045, 0.22, 0, 0.16, 0, "accent", undefined, 8),
    box(0.36, 0.05, 0.08, 0, 0.28, 0, "metal"),
    box(0.07, 1.0, 0.028, 0, 0.8, 0, "body"),
    cone(0.04, 0.14, 0, 1.36, 0, "body", 4),
  ],
  mushroom: [
    cyl(0.08, 0.11, 0.34, 0, 0.17, 0, "accent", undefined, 8),
    sph(0.32, 0, 0.42, 0, "body", [1.28, 0.48, 1.28]),
    sph(0.05, 0.12, 0.5, 0.08, "accent"),
    sph(0.04, -0.1, 0.48, 0.06, "accent"),
    sph(0.035, 0.02, 0.52, -0.1, "accent"),
  ],
  tower: [
    cyl(0.62, 0.7, 1.65, 0, 0.825, 0, "body", undefined, 12),
    cone(0.86, 0.7, 0, 2.0, 0, "accent", 10),
    box(0.28, 0.5, 0.12, 0, 0.32, 0.64, "dark"),
    box(0.16, 0.2, 0.08, 0.24, 1.15, 0.6, "flame"),
    box(0.16, 0.2, 0.08, -0.24, 1.15, 0.6, "flame"),
  ],
};

export function kitParts(kit: string): Part[] {
  if (kit in KITS) return KITS[kit as KitId];
  return [];
}

export const KIT_MATERIAL: Record<KitId, Partial<MaterialSpec>> = {
  tree: { color: "#6f8f4e", accent: "#6b4630", roughness: 0.86, metalness: 0.02, texture: "none" },
  rock: { color: "#8a847b", roughness: 0.94, texture: "stone" },
  crate: { color: "#a56b3c", roughness: 0.78, texture: "planks" },
  barrel: { color: "#8d5a32", accent: "#c2b8a4", roughness: 0.74, texture: "wood" },
  lantern: { color: "#9aa0a6", metalness: 0.72, roughness: 0.32, texture: "metal" },
  well: { color: "#8d887f", roughness: 0.9, texture: "stone" },
  fence: { color: "#7a5340", roughness: 0.82, texture: "wood" },
  stairs: { color: "#9a9186", roughness: 0.88, texture: "stone" },
  arch: { color: "#9c9286", accent: "#d7cbb6", roughness: 0.86, texture: "stone" },
  column: { color: "#cbbfa8", accent: "#a89880", roughness: 0.7, texture: "stone" },
  chest: { color: "#7c4e2e", accent: "#c2a06a", roughness: 0.7, texture: "planks" },
  campfire: { color: "#6b4a32", accent: "#8d8478", roughness: 0.84, texture: "wood" },
  pot: { color: "#b46545", roughness: 0.62, texture: "clay" },
  cart: { color: "#8a5a34", accent: "#6e7278", roughness: 0.76, texture: "planks" },
  tent: { color: "#c46a45", accent: "#e4d2b0", roughness: 0.92, texture: "cloth" },
  shield: { color: "#7e2e2a", accent: "#d7c39a", roughness: 0.55, metalness: 0.12, texture: "none" },
  anvil: { color: "#5e646c", metalness: 0.84, roughness: 0.3, texture: "metal" },
  sword: { color: "#d5d8de", accent: "#6a4030", metalness: 0.88, roughness: 0.22, texture: "metal" },
  mushroom: { color: "#c4564a", accent: "#efe6d6", roughness: 0.7, texture: "none" },
  tower: { color: "#8f877c", accent: "#7a3a34", roughness: 0.84, texture: "stone" },
};
