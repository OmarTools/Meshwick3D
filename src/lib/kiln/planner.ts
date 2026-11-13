import { isShader, type ShaderId } from "./shaders";
import { isLowpoly, type LowpolyId } from "./lowpoly";
import {
  coerceCall,
  isEnvironment,
  type EnvironmentId,
  type MaterialSpec,
  type RecipeId,
  type ToolCall,
  type Vec3,
} from "./types";

export type LocalPlan = {
  title: string;
  environment?: EnvironmentId;
  operations: ToolCall[];
  note?: string;
};

const RECIPE_ALIASES: [RegExp, RecipeId][] = [
  [/desert camp|campsite|camp site/, "desert_camp"],
  [/temple gate|temple|gatehouse/, "temple_gate"],
  [/reliquary/, "reliquary"],
  [/potion shelf|apothecary|shelf of bottles/, "potion_shelf"],
  [/dockyard|dock side|wharf|harbor|harbour/, "dockyard"],
  [/shrine|sacred grove/, "shrine"],
  [/armou?ry|blacksmith/, "armory"],
  [/watchtower/, "watchtower"],
];

const ALIAS: Record<string, string> = {
  tree: "kit:tree",
  pine: "kit:tree",
  oak: "kit:tree",
  rock: "kit:rock",
  boulder: "kit:rock",
  stone: "kit:rock",
  crate: "kit:crate",
  box: "kit:crate",
  barrel: "kit:barrel",
  keg: "kit:barrel",
  lantern: "kit:lantern",
  lamp: "kit:lantern",
  torch: "kit:lantern",
  well: "kit:well",
  fence: "kit:fence",
  rail: "kit:fence",
  stair: "kit:stairs",
  step: "kit:stairs",
  arch: "kit:arch",
  gate: "kit:arch",
  column: "kit:column",
  pillar: "kit:column",
  chest: "kit:chest",
  coffer: "kit:chest",
  campfire: "kit:campfire",
  fire: "kit:campfire",
  bonfire: "kit:campfire",
  pot: "kit:pot",
  cart: "kit:cart",
  wagon: "kit:cart",
  tent: "kit:tent",
  shield: "kit:shield",
  anvil: "kit:anvil",
  sword: "kit:sword",
  blade: "kit:sword",
  mushroom: "kit:mushroom",
  toadstool: "kit:mushroom",
  tower: "kit:tower",
  vase: "lathe:vase",
  bowl: "lathe:bowl",
  bottle: "lathe:bottle",
  potion: "lathe:bottle",
  flask: "lathe:bottle",
  urn: "lathe:urn",
  chalice: "lathe:chalice",
  goblet: "lathe:chalice",
  house: "extrude:house",
  hut: "extrude:house",
  cottage: "extrude:house",
  wall: "extrude:wall",
  star: "extrude:star",
  gem: "extrude:gem",
  crystal: "extrude:gem",
  plaque: "extrude:plaque",
  sign: "extrude:plaque",
  wedge: "extrude:wedge",
  sphere: "prim:sphere",
  orb: "prim:sphere",
  ball: "prim:sphere",
  cylinder: "prim:cylinder",
  pipe: "prim:cylinder",
  cone: "prim:cone",
  torus: "prim:torus",
  hoop: "prim:torus",
  ring: "prim:ring",
  ringplate: "prim:ring",
  annulus: "prim:ring",
  plane: "prim:plane",
  floor: "prim:plane",
  capsule: "prim:capsule",
  icosa: "prim:icosa",
  dodeca: "prim:dodeca",
  dodecahedron: "prim:dodeca",
  gemstone: "prim:dodeca",
};

const COLORS: Record<string, Partial<MaterialSpec>> = {
  red: { color: "#a33b32" },
  copper: { color: "#c56a3a", metalness: 0.7, roughness: 0.32, texture: "metal" },
  gold: { color: "#d4a85a", metalness: 0.75, roughness: 0.28, texture: "metal" },
  wood: { color: "#8d5a32", texture: "wood" },
  oak: { color: "#8a5a32", texture: "planks" },
  stone: { color: "#8d887f", texture: "stone" },
  moss: { color: "#5f7a45", texture: "moss" },
  iron: { color: "#6e7278", metalness: 0.82, roughness: 0.32, texture: "metal" },
  bone: { color: "#e6dcc8", roughness: 0.5 },
  sand: { color: "#d7c39a", texture: "sand" },
  clay: { color: "#b46545", texture: "clay" },
  black: { color: "#1c1c1c", roughness: 0.5 },
  white: { color: "#ece7df" },
  blue: { color: "#3d5f8a" },
  green: { color: "#3f6b45" },
};

function lowpolyWord(word: string): LowpolyId | null {
  const aliases: Record<string, LowpolyId> = {
    pine: "pine",
    fir: "pine",
    evergreen: "pine",
    boulder: "boulder",
    rock: "boulder",
    crystal: "crystal",
    gem: "crystal",
    hut: "hut",
    cabin: "hut",
    hero: "hero",
    character: "hero",
    person: "hero",
    knight: "hero",
    villager: "hero",
    sword: "sword",
    blade: "sword",
    axe: "axe",
    hatchet: "axe",
    shield: "shield",
    boat: "boat",
    canoe: "boat",
    ship: "boat",
    fish: "fish",
    bird: "bird",
    stump: "stump",
    cliff: "cliff",
    crag: "cliff",
    chest: "chest",
  };
  const bare = word.toLowerCase();
  const hit = aliases[bare] ?? (bare.endsWith("s") ? aliases[bare.slice(0, -1)] : undefined);
  return hit && isLowpoly(hit) ? hit : null;
}

function canon(word: string): string | null {
  const bare = word.toLowerCase();
  if (ALIAS[bare]) return ALIAS[bare];
  if (bare.endsWith("s") && ALIAS[bare.slice(0, -1)]) return ALIAS[bare.slice(0, -1)];
  return null;
}

function colorFrom(text: string): Partial<MaterialSpec> | undefined {
  for (const [word, mat] of Object.entries(COLORS)) {
    if (new RegExp(`\\b${word}\\b`).test(text)) return mat;
  }
  return undefined;
}

function shaderFrom(text: string): ShaderId | undefined {
  const aliases: [RegExp, ShaderId][] = [
    [/hologram|holographic/, "hologram"],
    [/force ?field/, "forcefield"],
    [/toon|cel[- ]?shad/, "toon"],
    [/x-?ray/, "xray"],
    [/dissolv/, "dissolve"],
    [/glitch/, "glitch"],
    [/pixelat|pixel shader/, "pixel"],
    [/plasma/, "plasma"],
    [/toxic|radioactive/, "toxic"],
    [/lava/, "lava"],
    [/water shader|\bunderwater\b|\bocean\b/, "water"],
    [/frost|frozen|\bice shader\b/, "frost"],
    [/ghost|spectral/, "ghost"],
    [/iridescent|oil slick/, "iridescent"],
    [/digital rain|\bmatrix\b/, "matrix"],
    [/neon/, "neon"],
    [/rune/, "rune"],
    [/camouflage|\bcamo\b/, "camo"],
    [/portal/, "portal"],
    [/crystal shader|crystalline/, "crystal"],
    [/scanline|\bscan\b/, "scan"],
    [/ember/, "ember"],
    [/mossy shader|moss shader/, "moss"],
    [/gold shader|gilded/, "gold"],
  ];
  for (const [re, id] of aliases) {
    if (re.test(text) && isShader(id)) return id;
  }
  return undefined;
}

function withShader(plan: LocalPlan, text: string): LocalPlan {
  const shader = shaderFrom(text);
  if (!shader) return plan;
  const operations = plan.operations.length
    ? plan.operations
    : [spawn("prim:sphere", [0, 0, 0])];
  return { ...plan, title: plan.title === "Empty" ? shader : plan.title, operations: [...operations, { tool: "meshwick_set_shader", arguments: { shader } }] };
}
function environmentFrom(text: string): EnvironmentId | undefined {
  if (/night|moonlit/.test(text)) return "night";
  if (/dusk|sunset|evening/.test(text)) return "dusk";
  if (/noon|midday|daylight/.test(text)) return "noon";
  return undefined;
}

function spawn(key: string, at: Vec3, mat?: Partial<MaterialSpec>): ToolCall {
  const material = mat ? { ...mat } : undefined;
  const [kind, shape] = key.split(":");
  if (kind === "low") return { tool: "meshwick_add_lowpoly", arguments: { preset: shape, position: at, material } };
  if (kind === "kit") return { tool: "meshwick_add_kit", arguments: { kit: shape, position: at, material } };
  if (kind === "lathe") return { tool: "meshwick_add_lathe", arguments: { preset: shape, position: at, material } };
  if (kind === "extrude") return { tool: "meshwick_add_extrude", arguments: { preset: shape, position: at, material } };
  return { tool: "meshwick_add_primitive", arguments: { shape, position: at, material } };
}

export function localPlan(prompt: string): LocalPlan {
  const text = prompt.toLowerCase();
  const environment = environmentFrom(text);
  for (const [re, recipe] of RECIPE_ALIASES) {
    if (re.test(text)) {
      return withShader({
        title: recipe.replaceAll("_", " "),
        environment,
        operations: [{ tool: "meshwick_recipe", arguments: { recipe, ...(environment ? { environment } : {}) } }],
      }, text);
    }
  }
  const mat = colorFrom(text);
  const wantLow = /\blow[\s-]?poly\b|\bfaceted\b/.test(text);
  const found = new Map<string, number>();
  const consumed = new Set<string>();
  const take = (word: string, count: number) => {
    const bare = word.toLowerCase();
    if (!bare || consumed.has(bare)) return;
    if (wantLow) {
      const lowId = lowpolyWord(bare);
      if (lowId) {
        const key = `low:${lowId}`;
        found.set(key, Math.min(8, (found.get(key) ?? 0) + count));
        consumed.add(bare);
        return;
      }
    }
    const key = canon(bare);
    if (!key || found.has(key)) return;
    found.set(key, Math.min(8, (found.get(key) ?? 0) + count));
    consumed.add(bare);
  };
  for (const match of text.matchAll(/(\d+)\s+([a-z]+)/g)) {
    take(match[2] ?? "", Number(match[1]));
  }
  for (const word of text.split(/[^a-z]+/)) take(word, 1);
  if (wantLow && ![...found.keys()].some((key) => key.startsWith("low:"))) {
    for (const id of ["pine", "hero", "boulder", "crystal"] as const) found.set(`low:${id}`, 1);
  }
  if (found.size === 0) {
    const shaded = withShader({ title: "Empty", operations: [], note: "No props matched. Try “3 crates and a lantern”, “lowpoly hero”, or a layout like desert camp." }, text);
    if (shaded.operations.length) return { ...shaded, environment, note: undefined };
    return shaded;
  }
  const operations: ToolCall[] = [];
  let index = 0;
  for (const [key, count] of found) {
    const gap = key.startsWith("low:") || key.endsWith("tower") || key.endsWith("arch") || key.endsWith("cart") ? 1.9 : 1.45;
    for (let i = 0; i < count; i += 1) {
      const col = index % 4;
      const row = Math.floor(index / 4);
      const at: Vec3 = [(col - 1.5) * gap, 0, row * gap];
      operations.push(spawn(key, at, mat));
      index += 1;
      if (operations.length >= 18) break;
    }
  }
  return withShader({ title: wantLow ? "Lowpoly" : "Blockout", environment, operations }, text);
}

export function normalizeModelPlan(input: unknown): LocalPlan | null {
  if (!input || typeof input !== "object") return null;
  const raw = input as Record<string, unknown>;
  const opsIn = Array.isArray(raw.operations) ? raw.operations : Array.isArray(raw.ops) ? raw.ops : null;
  if (!opsIn) return null;
  const operations: ToolCall[] = [];
  for (const item of opsIn.slice(0, 18)) {
    const call = coerceCall(item);
    if (call) operations.push(call);
  }
  if (operations.length === 0) return null;
  const environment = typeof raw.environment === "string" && isEnvironment(raw.environment) ? raw.environment : undefined;
  const title = typeof raw.title === "string" && raw.title.trim() ? raw.title.trim().slice(0, 48) : "Forge";
  return { title, environment, operations };
}
