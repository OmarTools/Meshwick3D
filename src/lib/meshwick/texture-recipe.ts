/**
 * Editable texture recipes: a small node graph evaluated into one tileable
 * height field, a ramp-coloured albedo, and the same normal/ORM pipeline as
 * Texture Lab. Presets are ordinary trees, so an agent can request one, change
 * a single node, and resubmit it.
 */

import { hexToRgb } from "./paint";
import { pngDataUrl } from "./png-write";
import type { Vec3 } from "./types";
import {
  LAB_PATTERNS,
  normalMapFromHeight,
  ormMapFromHeight,
  type LabMap,
  type LabPattern,
} from "./texture-lab";

export const TEXTURE_RECIPE_NODES = [
  "noise",
  "bricks",
  "wood",
  "weave",
  "blend",
  "warp",
  "levels",
  "blur",
  "ramp",
] as const;

export type TextureRecipeOp = (typeof TEXTURE_RECIPE_NODES)[number];
export const TEXTURE_RECIPE_PRESETS = LAB_PATTERNS;
export type TextureRecipePreset = LabPattern;

export type BlendMode = "mix" | "add" | "multiply" | "screen" | "min" | "max";

export type TextureRecipeNode = {
  op: TextureRecipeOp;
  seed?: number;
  frequency?: number;
  octaves?: number;
  rows?: number;
  columns?: number;
  mortar?: number;
  rings?: number;
  warp?: number;
  threads?: number;
  mode?: BlendMode;
  amount?: number;
  low?: number;
  high?: number;
  gamma?: number;
  radius?: number;
  colorA?: string;
  colorB?: string;
  colorC?: string;
  children: TextureRecipeNode[];
};

export const RECIPE_MAX_NODES = 32;
export const RECIPE_MAX_DEPTH = 8;
export const RECIPE_MAX_SIZE = 512;

export type TextureRecipeOptions = {
  recipe?: unknown;
  preset?: string;
  size?: number;
  seed?: number;
  bump?: number;
  roughness?: number;
  metalness?: number;
};

export type TextureRecipeResult = {
  recipe: TextureRecipeNode;
  preset?: TextureRecipePreset;
  size: number;
  albedo: LabMap;
  normal: LabMap;
  metallicRoughness: LabMap;
};

const BLEND_MODES: BlendMode[] = ["mix", "add", "multiply", "screen", "min", "max"];
const OPS = new Set<string>(TEXTURE_RECIPE_NODES);

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function num(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function hex(value: unknown, fallback: string): string {
  return typeof value === "string" && /^#[0-9a-fA-F]{6}$/.test(value) ? value.toLowerCase() : fallback;
}

function sanitize(raw: unknown, depth: number, budget: { left: number }): TextureRecipeNode | string {
  if (!raw || typeof raw !== "object") return "recipe nodes must be objects";
  if (depth > RECIPE_MAX_DEPTH) return `recipe is deeper than ${RECIPE_MAX_DEPTH}`;
  if (budget.left <= 0) return `recipe has more than ${RECIPE_MAX_NODES} nodes`;
  const source = raw as Record<string, unknown>;
  const op = typeof source.op === "string" ? source.op : "";
  if (!OPS.has(op)) return `unknown recipe node "${op}"`;
  budget.left -= 1;

  const unary = op === "warp" || op === "levels" || op === "blur" || op === "ramp";
  const expected = op === "blend" ? 2 : unary ? 1 : 0;
  const rawChildren = Array.isArray(source.children) ? source.children : [];
  if (rawChildren.length !== expected) {
    return `${op} needs ${expected} ${expected === 1 ? "child" : "children"}`;
  }
  const children: TextureRecipeNode[] = [];
  for (const child of rawChildren) {
    const parsed = sanitize(child, depth + 1, budget);
    if (typeof parsed === "string") return parsed;
    children.push(parsed);
  }

  const node: TextureRecipeNode = { op: op as TextureRecipeOp, children };
  if (op === "noise") {
    node.frequency = Math.round(num(source.frequency, 1, 32, 5));
    node.octaves = Math.round(num(source.octaves, 1, 6, 4));
  }
  if (op === "bricks") {
    node.rows = Math.round(num(source.rows, 1, 16, 6));
    node.columns = Math.round(num(source.columns, 1, 16, 4));
    node.mortar = num(source.mortar, 0, 0.3, 0.06);
  }
  if (op === "wood") {
    node.rings = Math.round(num(source.rings, 1, 32, 12));
    node.warp = num(source.warp, 0, 1, 0.55);
  }
  if (op === "weave") node.threads = Math.round(num(source.threads, 2, 64, 16));
  if (op === "blend") {
    node.mode = typeof source.mode === "string" && (BLEND_MODES as readonly string[]).includes(source.mode)
      ? (source.mode as BlendMode)
      : "mix";
    node.amount = num(source.amount, 0, 1, 0.5);
  }
  if (op === "warp") {
    node.amount = num(source.amount, 0, 0.5, 0.15);
    node.frequency = Math.round(num(source.frequency, 1, 32, 4));
  }
  if (op === "levels") {
    node.low = num(source.low, 0, 0.99, 0.1);
    node.high = num(source.high, 0.01, 1, 0.9);
    if (node.high <= node.low) node.high = Math.min(1, node.low + 0.01);
    node.gamma = num(source.gamma, 0.1, 4, 1);
  }
  if (op === "blur") node.radius = Math.round(num(source.radius, 1, 8, 2));
  if (op === "ramp") {
    node.colorA = hex(source.colorA, "#3a342d");
    node.colorB = hex(source.colorB, "#c9baa4");
    if (typeof source.colorC === "string") node.colorC = hex(source.colorC, "#8a7562");
  }
  if (source.seed !== undefined) node.seed = Math.round(num(source.seed, 0, 9999, 0));
  return node;
}

function hash2(x: number, y: number, seed: number): number {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 69069);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

function wrap(value: number, period: number): number {
  return ((value % period) + period) % period;
}

function noise2(x: number, y: number, period: number, seed: number): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const xa = wrap(x0, period);
  const xb = wrap(x0 + 1, period);
  const ya = wrap(y0, period);
  const yb = wrap(y0 + 1, period);
  const a = hash2(xa, ya, seed);
  const b = hash2(xb, ya, seed);
  const c = hash2(xa, yb, seed);
  const d = hash2(xb, yb, seed);
  return (a * (1 - sx) + b * sx) * (1 - sy) + (c * (1 - sx) + d * sx) * sy;
}

function fbm(u: number, v: number, cells: number, octaves: number, seed: number): number {
  let sum = 0;
  let total = 0;
  let amplitude = 0.5;
  let period = cells;
  for (let octave = 0; octave < octaves; octave += 1) {
    sum += amplitude * noise2(u * period, v * period, period, seed + octave * 131);
    total += amplitude;
    amplitude *= 0.5;
    period *= 2;
  }
  return total > 0 ? sum / total : 0;
}

function sampleField(field: Float32Array, size: number, u: number, v: number): number {
  const x = wrap(u, 1) * size;
  const y = wrap(v, 1) * size;
  const x0 = Math.floor(x) % size;
  const y0 = Math.floor(y) % size;
  const x1 = (x0 + 1) % size;
  const y1 = (y0 + 1) % size;
  const fx = x - Math.floor(x);
  const fy = y - Math.floor(y);
  const a = field[y0 * size + x0];
  const b = field[y0 * size + x1];
  const c = field[y1 * size + x0];
  const d = field[y1 * size + x1];
  return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
}

function blurField(field: Float32Array, size: number, radius: number): Float32Array {
  const r = Math.max(1, Math.round(radius));
  const tmp = new Float32Array(field.length);
  const out = new Float32Array(field.length);
  for (let y = 0; y < size; y += 1) {
    const row = y * size;
    for (let x = 0; x < size; x += 1) {
      let sum = 0;
      for (let offset = -r; offset <= r; offset += 1) sum += field[row + wrap(x + offset, size)];
      tmp[row + x] = sum / (r * 2 + 1);
    }
  }
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let sum = 0;
      for (let offset = -r; offset <= r; offset += 1) sum += tmp[wrap(y + offset, size) * size + x];
      out[y * size + x] = sum / (r * 2 + 1);
    }
  }
  return out;
}

function fieldOf(node: TextureRecipeNode, size: number, seedOffset: number): Float32Array {
  const seed = (node.seed ?? 0) + seedOffset;
  const field = new Float32Array(size * size);
  if (node.op === "noise") {
    const frequency = node.frequency ?? 5;
    const octaves = node.octaves ?? 4;
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        field[y * size + x] = fbm(x / size, y / size, frequency, octaves, seed);
      }
    }
    return field;
  }
  if (node.op === "bricks") {
    const rows = node.rows ?? 6;
    const columns = node.columns ?? 4;
    const mortar = node.mortar ?? 0.06;
    for (let y = 0; y < size; y += 1) {
      const v = y / size;
      const row = Math.floor(v * rows);
      for (let x = 0; x < size; x += 1) {
        const u = x / size;
        const bx = (u * columns + (row % 2) * 0.5) % 1;
        const by = (v * rows) % 1;
        const edge = Math.min(bx, 1 - bx, by, 1 - by);
        const grain = noise2(u * 32, v * 32, 32, seed + 3) * 0.08;
        field[y * size + x] = edge < mortar ? 0.12 : clamp01(0.78 + grain);
      }
    }
    return field;
  }
  if (node.op === "wood") {
    const rings = node.rings ?? 12;
    const warp = node.warp ?? 0.55;
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const u = x / size;
        const v = y / size;
        const n = fbm(u, v, 3, 3, seed);
        field[y * size + x] = clamp01(0.5 + 0.5 * Math.sin((v * rings + n * 2 * warp) * Math.PI * 2));
      }
    }
    return field;
  }
  if (node.op === "weave") {
    const threads = node.threads ?? 16;
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        field[y * size + x] = clamp01(
          0.5 + 0.42 * Math.sin((x / size) * Math.PI * 2 * threads) * Math.sin((y / size) * Math.PI * 2 * threads),
        );
      }
    }
    return field;
  }
  if (node.op === "ramp") {
    return fieldOf(node.children[0], size, seedOffset);
  }
  if (node.op === "blend") {
    const a = fieldOf(node.children[0], size, seedOffset);
    const b = fieldOf(node.children[1], size, seedOffset);
    const amount = node.amount ?? 0.5;
    for (let index = 0; index < field.length; index += 1) {
      let mixed: number;
      switch (node.mode ?? "mix") {
        case "add":
          mixed = clamp01(a[index] + b[index]);
          break;
        case "multiply":
          mixed = a[index] * b[index];
          break;
        case "screen":
          mixed = 1 - (1 - a[index]) * (1 - b[index]);
          break;
        case "min":
          mixed = Math.min(a[index], b[index]);
          break;
        case "max":
          mixed = Math.max(a[index], b[index]);
          break;
        default:
          mixed = b[index];
      }
      field[index] = clamp01(a[index] * (1 - amount) + mixed * amount);
    }
    return field;
  }
  if (node.op === "warp") {
    const source = fieldOf(node.children[0], size, seedOffset);
    const amount = node.amount ?? 0.15;
    const frequency = node.frequency ?? 4;
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const u = x / size;
        const v = y / size;
        const nx = noise2(u * frequency, v * frequency, frequency, seed) - 0.5;
        const ny = noise2(u * frequency + 17, v * frequency + 31, frequency, seed + 7) - 0.5;
        field[y * size + x] = sampleField(source, size, u + nx * amount, v + ny * amount);
      }
    }
    return field;
  }
  if (node.op === "levels") {
    const source = fieldOf(node.children[0], size, seedOffset);
    const low = node.low ?? 0.1;
    const high = node.high ?? 0.9;
    const gamma = node.gamma ?? 1;
    for (let index = 0; index < field.length; index += 1) {
      const t = clamp01((source[index] - low) / Math.max(0.0001, high - low));
      field[index] = Math.pow(t, gamma);
    }
    return field;
  }
  if (node.op === "blur") {
    return blurField(fieldOf(node.children[0], size, seedOffset), size, node.radius ?? 2);
  }
  return field;
}

function rampColor(t: number, a: Vec3, b: Vec3, c?: Vec3): [number, number, number] {
  const value = clamp01(t);
  let from = a;
  let to = b;
  let local = value;
  if (c) {
    if (value < 0.5) {
      to = c;
      local = value * 2;
    } else {
      from = c;
      local = (value - 0.5) * 2;
    }
  }
  return [
    Math.round(255 * (from[0] + (to[0] - from[0]) * local)),
    Math.round(255 * (from[1] + (to[1] - from[1]) * local)),
    Math.round(255 * (from[2] + (to[2] - from[2]) * local)),
  ];
}

function ramp(field: TextureRecipeNode, colorA: string, colorB: string, colorC?: string): TextureRecipeNode {
  return {
    op: "ramp",
    colorA,
    colorB,
    ...(colorC ? { colorC } : {}),
    children: [field],
  };
}

function noise(frequency: number, octaves = 4): TextureRecipeNode {
  return { op: "noise", frequency, octaves, children: [] };
}

/** A copyable starting tree for every Texture Lab pattern family. */
export function textureRecipePreset(pattern: string): TextureRecipeNode {
  const id = (TEXTURE_RECIPE_PRESETS as readonly string[]).includes(pattern)
    ? (pattern as TextureRecipePreset)
    : "stone";
  switch (id) {
    case "flat":
      return ramp({ op: "levels", low: 0, high: 0.01, children: [noise(2, 1)] }, "#a89a84", "#d2c1ab");
    case "grain":
      return ramp({ op: "wood", rings: 32, warp: 0.3, children: [] }, "#4a2f1c", "#b98552");
    case "stone":
      return ramp(noise(5, 4), "#4e4a45", "#b8ada0");
    case "brick":
      return ramp({ op: "bricks", rows: 6, columns: 4, mortar: 0.06, children: [] }, "#3a2721", "#b06a4d");
    case "brushed":
      return ramp({ op: "warp", amount: 0.08, frequency: 24, children: [noise(18, 3)] }, "#45494b", "#aab2b4");
    case "rust":
      return ramp(
        {
          op: "blend",
          mode: "multiply",
          amount: 0.8,
          children: [noise(5, 4), noise(2, 2)],
        },
        "#3b2114",
        "#b56a34",
      );
    case "weave":
      return ramp({ op: "weave", threads: 16, children: [] }, "#3a3a3a", "#c9c2b4");
    case "plates":
      return ramp(
        {
          op: "bricks",
          rows: 4,
          columns: 4,
          mortar: 0.05,
          children: [],
        },
        "#44494c",
        "#9aa3a6",
      );
    case "organic":
      return ramp(
        {
          op: "blur",
          radius: 1,
          children: [noise(6, 5)],
        },
        "#31452c",
        "#9aad72",
      );
    case "cracks":
      return ramp(
        {
          op: "levels",
          low: 0.44,
          high: 0.5,
          gamma: 0.7,
          children: [noise(4, 4)],
        },
        "#2a1c16",
        "#d0803a",
      );
    case "stripes":
      return ramp({ op: "bricks", rows: 10, columns: 1, mortar: 0.45, children: [] }, "#3d3630", "#d8cbb5");
    case "speckle":
      return ramp(noise(24, 2), "#9b8b72", "#e0d3ba");
    default:
      return ramp(noise(5, 4), "#4e4a45", "#b8ada0");
  }
}

export function buildTextureRecipe(
  options: TextureRecipeOptions = {},
): TextureRecipeResult | { error: string } {
  const size = Math.round(Math.min(RECIPE_MAX_SIZE, Math.max(64, options.size ?? 256)));
  const seed = Math.round(Math.min(9999, Math.max(0, options.seed ?? 0)));
  const bump = Math.min(4, Math.max(0, options.bump ?? 1));
  const roughness = clamp01(options.roughness ?? 0.65);
  const metalness = clamp01(options.metalness ?? 0.1);
  const preset = typeof options.preset === "string" &&
    (TEXTURE_RECIPE_PRESETS as readonly string[]).includes(options.preset)
    ? (options.preset as TextureRecipePreset)
    : undefined;
  if (options.preset !== undefined && !preset) {
    return { error: `preset must be one of ${TEXTURE_RECIPE_PRESETS.join(", ")}` };
  }
  const source = options.recipe ?? textureRecipePreset(preset ?? "stone");
  const parsed = sanitize(source, 0, { left: RECIPE_MAX_NODES });
  if (typeof parsed === "string") return { error: parsed };
  if (parsed.op !== "ramp") return { error: "the recipe root must be a ramp node" };
  const child = parsed.children[0];
  if (!child) return { error: "ramp needs one child" };

  const height = fieldOf(child, size, seed);
  const base = hexToRgb(parsed.colorA ?? "#3a342d");
  const accent = hexToRgb(parsed.colorB ?? "#c9baa4");
  const mid = parsed.colorC ? hexToRgb(parsed.colorC) : undefined;
  const albedoPixels = new Uint8ClampedArray(size * size * 4);
  for (let index = 0; index < height.length; index += 1) {
    const [red, green, blue] = rampColor(height[index], base, accent, mid);
    const pixel = index * 4;
    albedoPixels[pixel] = red;
    albedoPixels[pixel + 1] = green;
    albedoPixels[pixel + 2] = blue;
    albedoPixels[pixel + 3] = 255;
  }

  const albedo = { ...pngDataUrl(size, size, albedoPixels), width: size, height: size };
  return {
    recipe: parsed,
    ...(preset ? { preset } : {}),
    size,
    albedo,
    normal: normalMapFromHeight(height, size, bump),
    metallicRoughness: ormMapFromHeight(height, size, roughness, metalness),
  };
}
