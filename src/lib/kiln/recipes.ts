import { KIT_MATERIAL } from "./kits";
import {
  material,
  type EnvironmentId,
  type ExtrudeId,
  type KitId,
  type LatheId,
  type MaterialSpec,
  type Primitive,
  type RecipeId,
  type SceneLight,
  type SceneNode,
  type Vec3,
} from "./types";

export type BuiltRecipe = {
  name: string;
  environment: EnvironmentId;
  nodes: SceneNode[];
  lights: SceneLight[];
};

let seq = 0;

function reset() {
  seq = 0;
}

function node(
  kind: SceneNode["kind"],
  shape: string,
  name: string,
  position: Vec3,
  mat: Partial<MaterialSpec>,
  extra?: { rotation?: Vec3; scale?: Vec3; params?: Record<string, number> },
): SceneNode {
  seq += 1;
  return {
    id: `r${seq}`,
    name,
    kind,
    shape,
    params: extra?.params ?? {},
    position,
    rotation: extra?.rotation ?? [0, 0, 0],
    scale: extra?.scale ?? [1, 1, 1],
    pivot: [0, 0, 0],
    material: material(mat),
    visible: true,
  };
}

function kit(shape: KitId, name: string, position: Vec3, rotY = 0, scale = 1, mat?: Partial<MaterialSpec>): SceneNode {
  return node("kit", shape, name, position, { ...KIT_MATERIAL[shape], ...mat }, {
    rotation: [0, rotY, 0],
    scale: [scale, scale, scale],
  });
}

function prim(
  shape: Primitive,
  name: string,
  position: Vec3,
  params: Record<string, number>,
  mat: Partial<MaterialSpec>,
  scale = 1,
): SceneNode {
  return node("primitive", shape, name, position, mat, { params, scale: [scale, scale, scale] });
}

function turned(shape: LatheId, name: string, position: Vec3, mat: Partial<MaterialSpec>, scale = 1): SceneNode {
  return node("lathe", shape, name, position, mat, { scale: [scale, scale, scale] });
}

function solid(shape: ExtrudeId, name: string, position: Vec3, mat: Partial<MaterialSpec>, rotY = 0, scale = 1): SceneNode {
  return node("extrude", shape, name, position, mat, { rotation: [0, rotY, 0], scale: [scale, scale, scale] });
}

function glow(position: Vec3, color: string, intensity: number, distance = 7): SceneLight {
  seq += 1;
  return { id: `l${seq}`, color, intensity, position, distance };
}

const sand = { color: "#e4c890", roughness: 0.96, metalness: 0, texture: "sand" as const };
const stone = { color: "#9a9186", roughness: 0.9, metalness: 0.02, texture: "stone" as const };
const deck = { color: "#8d623c", roughness: 0.78, metalness: 0.02, texture: "planks" as const };

export function buildRecipe(id: RecipeId): BuiltRecipe {
  reset();
  switch (id) {
    case "desert_camp":
      return {
        name: "Desert camp",
        environment: "dusk",
        nodes: [
          prim("plane", "Sand", [0, 0.01, 0], { width: 10, depth: 10 }, sand),
          kit("tent", "Tent A", [-1.8, 0, 0.15], 16, 1.05, { color: "#c4623a", texture: "cloth" }),
          kit("tent", "Tent B", [1.9, 0, -0.2], 200, 0.92, { color: "#e6d3b0", texture: "cloth" }),
          kit("campfire", "Fire", [0.15, 0, 1.2], 8),
          kit("crate", "Crate", [1.3, 0, 1.45], 18),
          kit("barrel", "Barrel", [-1.4, 0, 1.4], -12),
          kit("lantern", "Lantern", [-1.4, 0.86, 1.4], 0, 0.72),
          kit("rock", "Boulder", [0.35, 0, -1.65], 0, 1.15),
          kit("rock", "Stone", [-1.05, 0, -1.4], 30, 0.7),
          kit("pot", "Pot", [-2.35, 0, 1.05], 0, 0.9),
        ],
        lights: [glow([0.15, 0.7, 1.2], "#ff8a3d", 10, 7)],
      };
    case "temple_gate":
      return {
        name: "Temple gate",
        environment: "studio",
        nodes: [
          prim("plane", "Flagstones", [0, 0.01, 0], { width: 11, depth: 11 }, stone),
          kit("arch", "Gate", [0, 0, 0]),
          kit("stairs", "Steps", [0, 0, 1.85], 0, 1.15),
          solid("wall", "Wall L", [-2.45, 0, 0], stone),
          solid("wall", "Wall R", [2.45, 0, 0], stone),
          kit("column", "Column L", [-2.45, 0, -1.55]),
          kit("column", "Column R", [2.45, 0, -1.55]),
          kit("lantern", "Sconce L", [-1.55, 0, 1.15], 0, 0.85),
          kit("lantern", "Sconce R", [1.55, 0, 1.15], 0, 0.85),
          kit("pot", "Urn", [0, 0, -1.35], 0, 1.05, { color: "#b46545", texture: "clay" }),
        ],
        lights: [glow([0, 1.6, 0.4], "#ffb15a", 6, 8)],
      };
    case "reliquary":
      return {
        name: "Reliquary",
        environment: "studio",
        nodes: [
          prim("plane", "Cloth", [0, 0.01, 0], { width: 6, depth: 6 }, { color: "#5c3d32", roughness: 0.9, texture: "cloth" }),
          prim("box", "Plinth", [0, 0, 0], { width: 1.6, height: 0.22, depth: 1.5 }, { ...stone, color: "#cbbfa8" }),
          kit("column", "Pillar", [0, 0.22, -0.55], 0, 0.72),
          turned("chalice", "Chalice", [0, 0.22, 0.18], {
            color: "#d4a85a",
            metalness: 0.78,
            roughness: 0.28,
            texture: "metal",
          }, 0.8),
          turned("urn", "Urn", [-0.48, 0.22, 0.28], { color: "#6e8f92", metalness: 0.45, roughness: 0.35, texture: "none" }, 0.62),
          solid("gem", "Gem", [0.48, 0.22, 0.32], {
            color: "#c4564a",
            emissive: "#ff6a3a",
            emissiveIntensity: 0.45,
            roughness: 0.25,
            metalness: 0.1,
            texture: "none",
          }, 20, 0.55),
          kit("lantern", "Lamp", [1.15, 0, 0.7], -20, 0.8),
        ],
        lights: [glow([0, 1.1, 0.2], "#ffd2a1", 5, 5)],
      };
    case "potion_shelf":
      return {
        name: "Potion shelf",
        environment: "studio",
        nodes: [
          prim("box", "Backboard", [0, 0, -0.48], { width: 1.9, height: 1.6, depth: 0.1 }, deck),
          prim("box", "Shelf A", [0, 0.32, -0.2], { width: 1.7, height: 0.08, depth: 0.46 }, { ...deck, color: "#6e4a2e" }),
          prim("box", "Shelf B", [0, 0.82, -0.2], { width: 1.7, height: 0.08, depth: 0.46 }, { ...deck, color: "#6e4a2e" }),
          prim("box", "Shelf C", [0, 1.28, -0.2], { width: 1.7, height: 0.08, depth: 0.46 }, { ...deck, color: "#6e4a2e" }),
          turned("bottle", "Crimson", [-0.5, 0.4, -0.12], { color: "#a33b32", roughness: 0.22, metalness: 0.08, emissive: "#5a1018", emissiveIntensity: 0.25 }, 0.4),
          turned("bottle", "Verdant", [0, 0.4, -0.08], { color: "#3f6b45", roughness: 0.22, metalness: 0.08, emissive: "#14301c", emissiveIntensity: 0.2 }, 0.42),
          turned("bottle", "Azure", [0.5, 0.4, -0.12], { color: "#3d5f8a", roughness: 0.22, metalness: 0.08, emissive: "#102038", emissiveIntensity: 0.25 }, 0.38),
          turned("vase", "Vase", [-0.45, 0.9, -0.1], { color: "#d2c1ab", roughness: 0.45, texture: "clay" }, 0.42),
          turned("urn", "Ink", [0.05, 0.9, -0.08], { color: "#2a2622", roughness: 0.35, metalness: 0.2 }, 0.4),
          turned("chalice", "Glass", [0.5, 0.9, -0.1], { color: "#d7e4ea", roughness: 0.12, metalness: 0.05, opacity: 0.85 }, 0.4),
          kit("chest", "Coffer", [1.55, 0, 0.15], -8, 0.9),
        ],
        lights: [],
      };
    case "dockyard":
      return {
        name: "Dockyard",
        environment: "noon",
        nodes: [
          prim("plane", "Deck", [0, 0.01, 0], { width: 10, depth: 8 }, deck),
          kit("cart", "Cart", [-1.7, 0, 0.15], 18, 1),
          kit("crate", "Crate A", [0.85, 0, 0.45], 12),
          kit("crate", "Crate B", [0.9, 0.66, 0.42], -6, 0.95),
          kit("crate", "Crate C", [1.6, 0, -0.35], 24),
          kit("barrel", "Keg A", [0.05, 0, 1.15], 0),
          kit("barrel", "Keg B", [0.6, 0, 1.3], 15),
          kit("fence", "Rail A", [-0.2, 0, -1.85]),
          kit("fence", "Rail B", [1.45, 0, -1.85]),
          kit("lantern", "Dock lamp", [1.6, 0.66, -0.35], 0, 0.75),
          kit("rock", "Bollard stone", [-2.4, 0, 1.4], 0, 0.85),
        ],
        lights: [],
      };
    case "shrine":
      return {
        name: "Night shrine",
        environment: "night",
        nodes: [
          prim("plane", "Moss", [0, 0.01, 0], { width: 10, depth: 10 }, { color: "#5f7348", roughness: 0.95, texture: "moss" }),
          kit("tree", "Cedar", [-1.4, 0, -0.4], 10, 1.15),
          kit("well", "Basin", [1.25, 0, 0.15], -8),
          kit("mushroom", "Cap", [0.55, 0, -1.45], 0, 0.85),
          kit("rock", "Stone A", [0.1, 0, 1.25], 0, 1),
          kit("rock", "Stone B", [-2.15, 0, 1.05], 20, 0.75),
          kit("pot", "Offering", [-0.35, 0, 1.2], 0, 0.85),
          kit("lantern", "Vigil", [1.25, 1.05, 0.15], 0, 0.7),
          kit("column", "Marker", [2.3, 0, -1.2], 0, 0.65),
        ],
        lights: [glow([1.25, 1.3, 0.15], "#ffb15a", 8, 6)],
      };
    case "armory":
      return {
        name: "Armory",
        environment: "studio",
        nodes: [
          prim("plane", "Boards", [0, 0.01, 0], { width: 8, depth: 7 }, deck),
          kit("anvil", "Anvil", [0.1, 0, 0.15], -8),
          kit("sword", "Blade", [-0.75, 0, 0.55], 24),
          kit("shield", "Shield", [0.95, 0, 0.45], -18),
          kit("chest", "Chest", [-1.35, 0, -0.45], 8),
          kit("crate", "Crate", [1.35, 0, -0.55], 16),
          kit("barrel", "Keg", [1.7, 0, 0.45], 0),
          kit("lantern", "Lamp", [-1.35, 0.7, -0.15], 0, 0.7),
        ],
        lights: [glow([-0.2, 1.2, 0.4], "#ffd2a1", 5, 6)],
      };
    case "watchtower":
      return {
        name: "Watchtower",
        environment: "dusk",
        nodes: [
          prim("plane", "Yard", [0, 0.01, 0], { width: 10, depth: 10 }, { color: "#c4a574", roughness: 0.94, texture: "sand" }),
          kit("tower", "Tower", [0, 0, 0]),
          kit("stairs", "Stair", [1.55, 0, 0.35], 90, 1),
          kit("fence", "Fence A", [-1.7, 0, 1.7]),
          kit("fence", "Fence B", [0.1, 0, 1.7]),
          kit("crate", "Supplies", [-1.55, 0, -0.15], 12),
          kit("lantern", "Watch light", [0.75, 0, 0.95], 0, 0.85),
          kit("rock", "Rubble", [1.9, 0, -1.25], 0, 1.05),
          kit("tree", "Pine", [-2.25, 0, -1.35], -20, 0.9),
        ],
        lights: [glow([0.2, 1.8, 0.4], "#ffb07a", 7, 8)],
      };
    default:
      return { name: "Untitled", environment: "studio", nodes: [], lights: [] };
  }
}
