/**
 * Image-driven mesh edits: displacement from a PNG height field, and palette
 * snapping for vertex colours.
 *
 * Both keep vertex order and count, so rigs, painted weights, and any existing
 * deformation survive untouched.
 */

import type { PolyMesh } from "./lowpoly";
import { decodePngData, type PngImage } from "./png";

export type DisplaceAxis = "normals" | "y";
export type DisplaceChannel = "luminance" | "alpha";

export type DisplaceOptions = {
  /** Metres of displacement at full white. Negative carves inward. */
  amount?: number;
  axis?: DisplaceAxis;
  channel?: DisplaceChannel;
  /** Scale displacement by PNG alpha so cut-out backgrounds stay flat. Default true. */
  mask?: boolean;
};

export type DisplaceResult = { mesh: PolyMesh; minimum: number; maximum: number } | { error: string };
export type PaletteResult = { mesh: PolyMesh; used: number } | { error: string };

export type MaskOptions = {
  /** Alpha cutoff 1-255. 0 keeps the soft alpha as a partial mask. */
  threshold?: number;
  /** Pin transparent pixels instead of opaque ones. */
  invert?: boolean;
};

export type MaskResult = { mesh: PolyMesh; pinned: number; free: number } | { error: string };

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === "number" && Number.isFinite(value) ? value : fallback;
  return Math.min(max, Math.max(min, n));
}

function sampleBilinear(image: PngImage, u: number, v: number, channel: DisplaceChannel): { value: number; alpha: number } {
  const x = Math.min(image.width - 1, Math.max(0, u * (image.width - 1)));
  const y = Math.min(image.height - 1, Math.max(0, v * (image.height - 1)));
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const x1 = Math.min(image.width - 1, x0 + 1);
  const y1 = Math.min(image.height - 1, y0 + 1);
  const fx = x - x0;
  const fy = y - y0;
  const read = (px: number, py: number) => {
    const o = (py * image.width + px) * 4;
    if (channel === "alpha") return image.data[o + 3] / 255;
    const r = image.data[o] / 255;
    const g = image.data[o + 1] / 255;
    const b = image.data[o + 2] / 255;
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const coverage = (px: number, py: number) => image.data[(py * image.width + px) * 4 + 3] / 255;
  const top = read(x0, y0) * (1 - fx) + read(x1, y0) * fx;
  const bottom = read(x0, y1) * (1 - fx) + read(x1, y1) * fx;
  const alphaTop = coverage(x0, y0) * (1 - fx) + coverage(x1, y0) * fx;
  const alphaBottom = coverage(x0, y1) * (1 - fx) + coverage(x1, y1) * fx;
  return {
    value: top * (1 - fy) + bottom * fy,
    alpha: alphaTop * (1 - fy) + alphaBottom * fy,
  };
}

function vertexNormals(positions: readonly number[], indices: readonly number[]): Float32Array {
  const normals = new Float32Array(positions.length);
  for (let t = 0; t + 2 < indices.length; t += 3) {
    const ia = indices[t] * 3;
    const ib = indices[t + 1] * 3;
    const ic = indices[t + 2] * 3;
    const abx = positions[ib] - positions[ia];
    const aby = positions[ib + 1] - positions[ia + 1];
    const abz = positions[ib + 2] - positions[ia + 2];
    const acx = positions[ic] - positions[ia];
    const acy = positions[ic + 1] - positions[ia + 1];
    const acz = positions[ic + 2] - positions[ia + 2];
    const nx = aby * acz - abz * acy;
    const ny = abz * acx - abx * acz;
    const nz = abx * acy - aby * acx;
    for (const index of [ia, ib, ic]) {
      normals[index] += nx;
      normals[index + 1] += ny;
      normals[index + 2] += nz;
    }
  }
  for (let i = 0; i < normals.length; i += 3) {
    const length = Math.hypot(normals[i], normals[i + 1], normals[i + 2]);
    if (length > 1e-8) {
      normals[i] /= length;
      normals[i + 1] /= length;
      normals[i + 2] /= length;
    } else {
      normals[i + 1] = 1;
    }
  }
  return normals;
}

/**
 * Project a PNG alpha channel over the mesh's XZ bounds and store it as a
 * per-vertex sculpt mask. Sculpt ops multiply their movement by this mask, so
 * transparent pixels stay pinned while opaque pixels keep moving.
 */
export function maskMesh(mesh: PolyMesh, dataUrl: string, options: MaskOptions = {}): MaskResult {
  let image: PngImage;
  try {
    image = decodePngData(dataUrl);
  } catch (error) {
    const reason = error instanceof Error ? error.message : "unreadable image";
    return { error: `could not decode PNG: ${reason}` };
  }
  if (mesh.positions.length < 3) return { error: "that mesh has no vertices to mask" };

  const threshold = clampNumber(options.threshold, 0, 255, 0);
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < mesh.positions.length; i += 3) {
    minX = Math.min(minX, mesh.positions[i]);
    maxX = Math.max(maxX, mesh.positions[i]);
    minZ = Math.min(minZ, mesh.positions[i + 2]);
    maxZ = Math.max(maxZ, mesh.positions[i + 2]);
  }
  const spanX = maxX - minX;
  const spanZ = maxZ - minZ;
  const mask: number[] = [];
  let pinned = 0;
  for (let i = 0; i < mesh.positions.length; i += 3) {
    const u = spanX > 1e-6 ? (mesh.positions[i] - minX) / spanX : 0.5;
    const v = spanZ > 1e-6 ? (mesh.positions[i + 2] - minZ) / spanZ : 0.5;
    let value = sampleBilinear(image, u, v, "alpha").alpha;
    if (threshold > 0) value = value * 255 >= threshold ? 1 : 0;
    if (options.invert === true) value = 1 - value;
    mask.push(value);
    if (value < 0.5) pinned += 1;
  }
  return { mesh: { ...mesh, mask }, pinned, free: mask.length - pinned };
}

export function displaceMesh(mesh: PolyMesh, dataUrl: string, options: DisplaceOptions = {}): DisplaceResult {
  let image: PngImage;
  try {
    image = decodePngData(dataUrl);
  } catch (error) {
    const reason = error instanceof Error ? error.message : "unreadable image";
    return { error: `could not decode PNG: ${reason}` };
  }

  const amount = clampNumber(options.amount, -2, 2, 0.12);
  const axis: DisplaceAxis = options.axis === "y" ? "y" : "normals";
  const channel: DisplaceChannel = options.channel === "alpha" ? "alpha" : "luminance";
  const masked = options.mask !== false;

  const positions = mesh.positions.slice();
  const normals = axis === "normals" ? vertexNormals(mesh.positions, mesh.indices) : null;
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    minX = Math.min(minX, positions[i]);
    maxX = Math.max(maxX, positions[i]);
    minZ = Math.min(minZ, positions[i + 2]);
    maxZ = Math.max(maxZ, positions[i + 2]);
  }
  const spanX = maxX - minX;
  const spanZ = maxZ - minZ;

  let minimum = 0;
  let maximum = 0;
  for (let i = 0; i < positions.length; i += 3) {
    const u = spanX > 1e-6 ? (positions[i] - minX) / spanX : 0.5;
    const v = spanZ > 1e-6 ? (positions[i + 2] - minZ) / spanZ : 0.5;
    const sample = sampleBilinear(image, u, v, channel);
    // Alpha is the height source when channel is alpha, so never mask it twice.
    const coverage = masked && channel !== "alpha" ? sample.alpha : 1;
    const shift = sample.value * coverage * amount;
    minimum = Math.min(minimum, shift);
    maximum = Math.max(maximum, shift);
    if (normals) {
      positions[i] += normals[i] * shift;
      positions[i + 1] += normals[i + 1] * shift;
      positions[i + 2] += normals[i + 2] * shift;
    } else {
      positions[i + 1] += shift;
    }
  }

  const mesh2: PolyMesh = { ...mesh, positions };
  return { mesh: mesh2, minimum, maximum };
}

function parseHex(value: string): [number, number, number] | null {
  const raw = value.trim().replace(/^#/, "");
  if (!/^[0-9a-f]{3}$/i.test(raw) && !/^[0-9a-f]{6}$/i.test(raw)) return null;
  const full = raw.length === 3 ? raw.split("").map((char) => char + char).join("") : raw;
  return [parseInt(full.slice(0, 2), 16) / 255, parseInt(full.slice(2, 4), 16) / 255, parseInt(full.slice(4, 6), 16) / 255];
}

export function paletteMesh(mesh: PolyMesh, palette: readonly string[], options: { dither?: boolean } = {}): PaletteResult {
  if (!mesh.colors || mesh.colors.length < mesh.positions.length) {
    return { error: "palette needs vertex colours; sculpt or add a coloured mesh first" };
  }
  const swatches = palette
    .slice(0, 16)
    .map(parseHex)
    .filter((entry): entry is [number, number, number] => entry !== null);
  if (!swatches.length) return { error: "palette needs at least one hex colour" };

  const colors = mesh.colors.slice();
  const dither = options.dither === true;
  const used = new Set<number>();

  for (let vertex = 0; vertex < colors.length / 3; vertex += 1) {
    const r = colors[vertex * 3];
    const g = colors[vertex * 3 + 1];
    const b = colors[vertex * 3 + 2];
    let bestIndex = 0;
    let bestDistance = Infinity;
    let secondIndex = 0;
    let secondDistance = Infinity;
    for (let i = 0; i < swatches.length; i += 1) {
      const [sr, sg, sb] = swatches[i];
      const distance = (r - sr) ** 2 + (g - sg) ** 2 + (b - sb) ** 2;
      if (distance < bestDistance) {
        secondIndex = bestIndex;
        secondDistance = bestDistance;
        bestDistance = distance;
        bestIndex = i;
      } else if (distance < secondDistance) {
        secondDistance = distance;
        secondIndex = i;
      }
    }

    let chosen = bestIndex;
    if (dither && swatches.length > 1 && Number.isFinite(secondDistance)) {
      const bias = bestDistance / (bestDistance + secondDistance) - 0.5;
      const hash = Math.abs(Math.sin(vertex * 12.9898 + colors[vertex * 3] * 78.233 + colors[vertex * 3 + 2] * 37.719) * 43758.5453) % 1;
      if (hash < bias) chosen = secondIndex;
    }
    const [sr, sg, sb] = swatches[chosen];
    colors[vertex * 3] = sr;
    colors[vertex * 3 + 1] = sg;
    colors[vertex * 3 + 2] = sb;
    used.add(chosen);
  }

  return { mesh: { ...mesh, colors }, used: used.size };
}
