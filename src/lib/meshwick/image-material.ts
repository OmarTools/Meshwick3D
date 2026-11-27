/**
 * Photo / generated image -> tileable PBR map set, without a canvas.
 *
 * One decoded PNG drives albedo, a tangent-space normal map, and a packed
 * metallic-roughness map (R occlusion, G roughness, B metalness). The same
 * helper runs in Node and in the browser bundle, so MCP calls and local edits
 * produce identical pixels.
 */

import { decodePngData, type PngImage } from "./png";
import { pngDataUrl } from "./png-write";

export type ImageMaterialOptions = {
  /** Output map edge in pixels, 64-512. */
  size?: number;
  /** Cross-blend the borders so the result tiles. Default true. */
  seamless?: boolean;
  /** Remove baked-in lighting gradients, 0-1. Default 0.6. */
  delight?: number;
  /** Normal-map slope multiplier, 0-10. Default 2. */
  normalStrength?: number;
  /** Base roughness, 0-1. Default 0.7. */
  roughness?: number;
  /** How strongly luminance modulates roughness, 0-1. Default 0.35. */
  roughContrast?: number;
  /** Flat metalness, 0-1. Default 0. */
  metalness?: number;
  /** Albedo multiplier, 0.1-3. Default 1. */
  brightness?: number;
  /** Fine-detail height multiplier, 0-3. Default 1. */
  heightDetail?: number;
};

export type ImageMaterialMap = { image: string; bytes: number };

export type ImageMaterialResult = {
  size: number;
  source: { width: number; height: number };
  albedo: ImageMaterialMap;
  normal: ImageMaterialMap;
  metallicRoughness: ImageMaterialMap;
};

export type ImageMaterialOutcome = ImageMaterialResult | { error: string };

function clamp(value: number, min: number, max: number, fallback: number): number {
  const n = typeof value === "number" && Number.isFinite(value) ? value : fallback;
  return Math.min(max, Math.max(min, n));
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

/** Bilinear sample of a centre-cropped square of the source image, in 0..1 RGB. */
function resample(image: PngImage, size: number): Float32Array {
  const side = Math.min(image.width, image.height);
  const left = (image.width - side) / 2;
  const top = (image.height - side) / 2;
  const scale = side / size;
  const out = new Float32Array(size * size * 3);
  const read = (px: number, py: number): [number, number, number] => {
    const offset = (py * image.width + px) * 4;
    return [image.data[offset] / 255, image.data[offset + 1] / 255, image.data[offset + 2] / 255];
  };
  for (let y = 0; y < size; y += 1) {
    const sy = Math.min(image.height - 1, Math.max(0, top + (y + 0.5) * scale - 0.5));
    const y0 = Math.floor(sy);
    const y1 = Math.min(image.height - 1, y0 + 1);
    const fy = sy - y0;
    for (let x = 0; x < size; x += 1) {
      const sx = Math.min(image.width - 1, Math.max(0, left + (x + 0.5) * scale - 0.5));
      const x0 = Math.floor(sx);
      const x1 = Math.min(image.width - 1, x0 + 1);
      const fx = sx - x0;
      const a = read(x0, y0);
      const b = read(x1, y0);
      const c = read(x0, y1);
      const d = read(x1, y1);
      const offset = (y * size + x) * 3;
      for (let channel = 0; channel < 3; channel += 1) {
        const topMix = a[channel] * (1 - fx) + b[channel] * fx;
        const bottomMix = c[channel] * (1 - fx) + d[channel] * fx;
        out[offset + channel] = topMix * (1 - fy) + bottomMix * fy;
      }
    }
  }
  return out;
}

/** Seamless by cross-blending the original with a half-shifted copy. */
function makeSeamless(rgb: Float32Array, size: number): Float32Array {
  const out = new Float32Array(rgb.length);
  const half = Math.floor(size / 2);
  for (let y = 0; y < size; y += 1) {
    const wy = Math.sin((Math.PI * (y + 0.5)) / size) ** 2;
    const shiftedY = (y + half) % size;
    for (let x = 0; x < size; x += 1) {
      const wx = Math.sin((Math.PI * (x + 0.5)) / size) ** 2;
      const weight = wx * wy;
      const source = (y * size + x) * 3;
      const shifted = (shiftedY * size + ((x + half) % size)) * 3;
      for (let channel = 0; channel < 3; channel += 1) {
        out[source + channel] = rgb[source + channel] * weight + rgb[shifted + channel] * (1 - weight);
      }
    }
  }
  return out;
}

/** Separable box blur with wrap-around, so blurs stay seamless. */
function blur(src: Float32Array, size: number, radius: number): Float32Array {
  const r = Math.max(0, Math.round(radius));
  if (r < 1) return src.slice();
  const width = r * 2 + 1;
  const tmp = new Float32Array(src.length);
  const out = new Float32Array(src.length);
  for (let y = 0; y < size; y += 1) {
    const row = y * size;
    let sum = 0;
    for (let k = -r; k <= r; k += 1) sum += src[row + ((k + size) % size)];
    for (let x = 0; x < size; x += 1) {
      tmp[row + x] = sum / width;
      sum += src[row + ((x + r + 1) % size)] - src[row + ((x - r + size) % size)];
    }
  }
  for (let x = 0; x < size; x += 1) {
    let sum = 0;
    for (let k = -r; k <= r; k += 1) sum += tmp[((k + size) % size) * size + x];
    for (let y = 0; y < size; y += 1) {
      out[y * size + x] = sum / width;
      sum += tmp[((y + r + 1) % size) * size + x] - tmp[((y - r + size) % size) * size + x];
    }
  }
  return out;
}

function percentile98(values: Float32Array): number {
  const sorted = Array.from(values, (value) => Math.abs(value)).sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.98))] ?? 0;
}

/**
 * Build a tileable PBR set from a PNG data URL. Alpha is ignored: the RGB
 * pixels are treated as the surface.
 */
export function buildImageMaterial(dataUrl: string, options: ImageMaterialOptions = {}): ImageMaterialOutcome {
  if (typeof dataUrl !== "string" || !dataUrl.trim()) return { error: "pass a PNG data URL in image" };
  let image: PngImage;
  try {
    image = decodePngData(dataUrl);
  } catch (error) {
    return { error: `could not decode PNG: ${error instanceof Error ? error.message : "unreadable image"}` };
  }
  if (image.width < 2 || image.height < 2) return { error: "image is too small; use at least 2x2 pixels" };

  const size = Math.round(clamp(options.size ?? 256, 64, 512, 256));
  const seamless = options.seamless !== false;
  const delight = clamp(options.delight ?? 0.6, 0, 1, 0.6);
  const normalStrength = clamp(options.normalStrength ?? 2, 0, 10, 2);
  const roughnessBase = clamp(options.roughness ?? 0.7, 0, 1, 0.7);
  const roughContrast = clamp(options.roughContrast ?? 0.35, 0, 1, 0.35);
  const metalness = clamp(options.metalness ?? 0, 0, 1, 0);
  const brightness = clamp(options.brightness ?? 1, 0.1, 3, 1);
  const heightDetail = clamp(options.heightDetail ?? 1, 0, 3, 1);

  let rgb = resample(image, size);
  if (seamless) rgb = makeSeamless(rgb, size);

  const count = size * size;
  const luminance = new Float32Array(count);
  for (let i = 0; i < count; i += 1) {
    luminance[i] = 0.299 * rgb[i * 3] + 0.587 * rgb[i * 3 + 1] + 0.114 * rgb[i * 3 + 2];
  }

  if (delight > 0) {
    const low = blur(luminance, size, size / 5);
    let mean = 0;
    for (let i = 0; i < count; i += 1) mean += luminance[i];
    mean /= count;
    for (let i = 0; i < count; i += 1) {
      const gain = Math.pow(Math.min(2.5, Math.max(0.4, mean / Math.max(low[i], 0.04))), delight);
      rgb[i * 3] = clamp01(rgb[i * 3] * gain);
      rgb[i * 3 + 1] = clamp01(rgb[i * 3 + 1] * gain);
      rgb[i * 3 + 2] = clamp01(rgb[i * 3 + 2] * gain);
      luminance[i] = 0.299 * rgb[i * 3] + 0.587 * rgb[i * 3 + 1] + 0.114 * rgb[i * 3 + 2];
    }
  }

  const albedo = new Uint8ClampedArray(count * 4);
  for (let i = 0; i < count; i += 1) {
    albedo[i * 4] = Math.round(clamp01(rgb[i * 3] * brightness) * 255);
    albedo[i * 4 + 1] = Math.round(clamp01(rgb[i * 3 + 1] * brightness) * 255);
    albedo[i * 4 + 2] = Math.round(clamp01(rgb[i * 3 + 2] * brightness) * 255);
    albedo[i * 4 + 3] = 255;
  }

  const fine = blur(luminance, size, Math.max(1, size / 24));
  const height = new Float32Array(count);
  const highPass = new Float32Array(count);
  for (let i = 0; i < count; i += 1) highPass[i] = luminance[i] - fine[i];
  const scale = Math.max(percentile98(highPass), 1e-4);
  for (let i = 0; i < count; i += 1) {
    height[i] = clamp01(0.5 + 0.45 * Math.min(1, Math.max(-1, (highPass[i] / scale) * heightDetail)));
  }

  const normal = new Uint8ClampedArray(count * 4);
  const k = (normalStrength * size) / 256;
  for (let y = 0; y < size; y += 1) {
    const up = ((y - 1 + size) % size) * size;
    const down = ((y + 1) % size) * size;
    const row = y * size;
    for (let x = 0; x < size; x += 1) {
      const index = row + x;
      const dx = (height[row + ((x + 1) % size)] - height[row + ((x - 1 + size) % size)]) * 0.5;
      const dy = (height[up + x] - height[down + x]) * 0.5;
      const nx = -dx * k * 8;
      const ny = -dy * k * 8;
      const length = Math.hypot(nx, ny, 1);
      normal[index * 4] = Math.round((nx / length) * 0.5 * 255 + 127.5);
      normal[index * 4 + 1] = Math.round((ny / length) * 0.5 * 255 + 127.5);
      normal[index * 4 + 2] = Math.round((1 / length) * 0.5 * 255 + 127.5);
      normal[index * 4 + 3] = 255;
    }
  }

  const cavity = blur(height, size, Math.max(1, (6 * size) / 256));
  let cavityMax = 1e-6;
  for (let i = 0; i < count; i += 1) cavityMax = Math.max(cavityMax, Math.abs(cavity[i] - height[i]));
  let minLum = Infinity;
  let maxLum = -Infinity;
  for (let i = 0; i < count; i += 1) {
    minLum = Math.min(minLum, luminance[i]);
    maxLum = Math.max(maxLum, luminance[i]);
  }
  const span = Math.max(maxLum - minLum, 1e-6);

  const metallicRoughness = new Uint8ClampedArray(count * 4);
  for (let i = 0; i < count; i += 1) {
    const local = (cavity[i] - height[i]) / cavityMax;
    const ao = clamp01(1 - 0.5 * clamp01(local * 1.5 + 0.1));
    const normalized = (luminance[i] - minLum) / span;
    const rough = clamp01(roughnessBase + roughContrast * (0.5 - normalized));
    metallicRoughness[i * 4] = Math.round(ao * 255);
    metallicRoughness[i * 4 + 1] = Math.round(rough * 255);
    metallicRoughness[i * 4 + 2] = Math.round(metalness * 255);
    metallicRoughness[i * 4 + 3] = 255;
  }

  return {
    size,
    source: { width: image.width, height: image.height },
    albedo: pngDataUrl(size, size, albedo),
    normal: pngDataUrl(size, size, normal),
    metallicRoughness: pngDataUrl(size, size, metallicRoughness),
  };
}
