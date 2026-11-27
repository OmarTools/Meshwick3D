import { hexToRgb } from "./paint";
import { pngDataUrl } from "./png-write";
import type { Vec3 } from "./types";

/**
 * Texture Lab: turn a material's procedural texture into a matching PBR map
 * set without a browser canvas. One tileable height field drives all three
 * maps, so the normal and roughness detail line up with the albedo.
 */

export const LAB_PATTERNS = [
  "flat",
  "grain",
  "stone",
  "brick",
  "brushed",
  "rust",
  "weave",
  "plates",
  "organic",
  "cracks",
  "stripes",
  "speckle",
] as const;

export type LabPattern = (typeof LAB_PATTERNS)[number];

export function labPatternFor(texture: string): LabPattern {
  switch (texture) {
    case "wood":
    case "planks":
      return "grain";
    case "stone":
      return "stone";
    case "brick":
      return "brick";
    case "metal":
    case "brushed_metal":
    case "weathered_metal":
      return "brushed";
    case "rust":
      return "rust";
    case "cloth":
    case "carbon_fiber":
      return "weave";
    case "clay":
      return "organic";
    case "hex":
    case "scifi_plating":
    case "circuit":
      return "plates";
    case "sand":
      return "speckle";
    case "moss":
      return "organic";
    case "lava":
      return "cracks";
    case "stripes":
      return "stripes";
    default:
      return "flat";
  }
}

export type TextureLabOptions = {
  texture?: string;
  pattern?: LabPattern;
  size?: number;
  seed?: number;
  /** Normal-map slope multiplier; 0 makes a flat normal map. */
  bump?: number;
  roughness?: number;
  metalness?: number;
  color?: string;
  accent?: string;
};

export type LabMap = { image: string; width: number; height: number; bytes: number };

export type TextureLabResult = {
  texture: string;
  pattern: LabPattern;
  size: number;
  albedo: LabMap;
  normal: LabMap;
  metallicRoughness: LabMap;
};

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function hash2(x: number, y: number, seed: number): number {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 69069);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

function wrap(value: number, period: number): number {
  return ((value % period) + period) % period;
}

/** Value noise on a wrapping lattice, so u/v 0 and 1 match exactly. */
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

function fbm(u: number, v: number, period: number, octaves: number, seed: number): number {
  let sum = 0;
  let amplitude = 0.5;
  let total = 0;
  let cells = period;
  for (let octave = 0; octave < octaves; octave += 1) {
    sum += amplitude * noise2(u * cells, v * cells, cells, seed + octave * 131);
    total += amplitude;
    amplitude *= 0.5;
    cells *= 2;
  }
  return total > 0 ? sum / total : 0;
}

/** Height in 0..1. Every pattern repeats at the UV seam. */
export function labHeight(pattern: LabPattern, u: number, v: number, seed: number): number {
  switch (pattern) {
    case "flat":
      return 0.5;
    case "grain": {
      const warp = fbm(u, v, 3, 3, seed);
      return clamp01(0.5 + 0.32 * Math.sin((v * 7 + warp * 2.2) * Math.PI * 2) + 0.08 * fbm(u, v, 9, 2, seed + 7));
    }
    case "stone":
      return clamp01(0.32 + 0.58 * fbm(u, v, 5, 4, seed));
    case "brick": {
      const rows = 6;
      const columns = 4;
      const row = Math.floor(v * rows);
      const bx = (u * columns + (row % 2) * 0.5) % 1;
      const by = (v * rows) % 1;
      if (bx < 0.05 || by < 0.06) return clamp01(0.1 + 0.1 * fbm(u, v, 12, 2, seed));
      return clamp01(0.72 + 0.18 * fbm(u * 3, v * 3, 8, 3, seed + 3));
    }
    case "brushed":
      return clamp01(0.5 + 0.3 * (noise2(u * 3, v * 90, 90, seed) - 0.5) * 2 + 0.06 * (noise2(u * 80, v * 4, 80, seed + 1) - 0.5));
    case "rust": {
      const fine = fbm(u, v, 4, 4, seed);
      const patch = fbm(u, v, 2, 2, seed + 11);
      return clamp01(0.24 + 0.62 * fine * (patch > 0.45 ? 1 : 0.35));
    }
    case "weave":
      return clamp01(0.5 + 0.28 * Math.sin(u * Math.PI * 32) * Math.sin(v * Math.PI * 32));
    case "plates": {
      const cells = 4;
      const x = (u * cells) % 1;
      const y = (v * cells) % 1;
      const edge = Math.min(x, 1 - x, y, 1 - y);
      if (edge < 0.05) return 0.16;
      const rivet = Math.hypot(x - 0.5, y - 0.5);
      return clamp01(0.7 + (rivet < 0.05 ? 0.16 : 0) + 0.05 * fbm(u, v, 10, 2, seed));
    }
    case "organic":
      return clamp01(0.4 + 0.52 * fbm(u, v, 6, 4, seed));
    case "cracks": {
      const ridge = Math.abs(2 * fbm(u, v, 4, 4, seed) - 1);
      return clamp01(ridge < 0.08 ? 0.06 : 0.7 + 0.24 * ridge);
    }
    case "stripes": {
      const band = ((u + v) * 6) % 1;
      return band < 0.5 ? 0.32 : 0.86;
    }
    case "speckle":
      return clamp01(0.45 + 0.35 * noise2(u * 96, v * 96, 96, seed) + 0.1 * fbm(u, v, 8, 2, seed));
    default:
      return 0.5;
  }
}

function mix(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function colorByte(base: Vec3, accent: Vec3, height: number, pattern: LabPattern): [number, number, number] {
  const groove = pattern === "brick" || pattern === "plates" || pattern === "cracks" ? clamp01((0.32 - height) * 2.4) : 0;
  const shade = 0.58 + 0.44 * height;
  const tone = (channel: 0 | 1 | 2) => Math.round(255 * Math.min(1, Math.max(0, mix(base[channel], accent[channel], groove * 0.55) * shade)));
  return [tone(0), tone(1), tone(2)];
}

/** Tangent-space normal map from a wrapping 0..1 height field. */
export function normalMapFromHeight(height: Float32Array, size: number, bump: number): LabMap {
  const normal = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    const up = ((y - 1 + size) % size) * size;
    const down = ((y + 1) % size) * size;
    const row = y * size;
    for (let x = 0; x < size; x += 1) {
      const pixel = (row + x) * 4;
      const left = height[row + ((x - 1 + size) % size)];
      const right = height[row + ((x + 1) % size)];
      const dx = (left - right) * bump * 6;
      const dy = (height[up + x] - height[down + x]) * bump * 6;
      const length = Math.hypot(dx, dy, 1);
      normal[pixel] = Math.round((dx / length) * 0.5 * 255 + 127.5);
      normal[pixel + 1] = Math.round((dy / length) * 0.5 * 255 + 127.5);
      normal[pixel + 2] = Math.round((1 / length) * 0.5 * 255 + 127.5);
      normal[pixel + 3] = 255;
    }
  }
  return { ...pngDataUrl(size, size, normal), width: size, height: size };
}

/** Packed metallic-roughness map: R occlusion, G roughness, B metalness. */
export function ormMapFromHeight(
  height: Float32Array,
  size: number,
  roughness: number,
  metalness: number,
): LabMap {
  const pixels = new Uint8ClampedArray(size * size * 4);
  for (let index = 0; index < height.length; index += 1) {
    const h = height[index];
    const pixel = index * 4;
    pixels[pixel] = Math.round(255 * clamp01(0.7 + 0.3 * h));
    pixels[pixel + 1] = Math.round(255 * clamp01(roughness * (0.85 + 0.3 * h)));
    pixels[pixel + 2] = Math.round(255 * clamp01(metalness * (0.9 + 0.2 * h)));
    pixels[pixel + 3] = 255;
  }
  return { ...pngDataUrl(size, size, pixels), width: size, height: size };
}

export function buildTextureLab(options: TextureLabOptions = {}): TextureLabResult {
  const texture = typeof options.texture === "string" ? options.texture : "stone";
  const pattern: LabPattern =
    options.pattern && (LAB_PATTERNS as readonly string[]).includes(options.pattern) ? options.pattern : labPatternFor(texture);
  const size = Math.round(Math.min(512, Math.max(64, options.size ?? 256)));
  const seed = Math.round(Math.min(9999, Math.max(0, options.seed ?? 0)));
  const bump = Math.min(4, Math.max(0, options.bump ?? 1));
  const roughness = clamp01(options.roughness ?? 0.65);
  const metalness = clamp01(options.metalness ?? 0.1);
  const base = hexToRgb(options.color ?? "#d2c1ab");
  const accent = hexToRgb(options.accent || options.color || "#7a6250");

  const height = new Float32Array(size * size);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) height[y * size + x] = labHeight(pattern, x / size, y / size, seed);
  }

  const albedo = new Uint8ClampedArray(size * size * 4);

  for (let y = 0; y < size; y += 1) {
    const row = y * size;
    for (let x = 0; x < size; x += 1) {
      const index = row + x;
      const h = height[index];
      const pixel = index * 4;
      const [red, green, blue] = colorByte(base, accent, h, pattern);
      albedo[pixel] = red;
      albedo[pixel + 1] = green;
      albedo[pixel + 2] = blue;
      albedo[pixel + 3] = 255;
    }
  }

  const pack = (pixels: Uint8ClampedArray): LabMap => ({ ...pngDataUrl(size, size, pixels), width: size, height: size });
  return {
    texture,
    pattern,
    size,
    albedo: pack(albedo),
    normal: normalMapFromHeight(height, size, bump),
    metallicRoughness: ormMapFromHeight(height, size, roughness, metalness),
  };
}
