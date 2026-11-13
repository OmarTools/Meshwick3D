import { worldMesh } from "./boolean";
import { hexToRgb } from "./paint";
import type { PolyMesh } from "./lowpoly";
import type { SceneNode, Vec3 } from "./types";

/**
 * 8-view impostor baker: an orthographic software rasterizer with a z-buffer,
 * flat shading, and a dependency-free PNG writer (stored-deflate blocks).
 * The result is a 4x2 sprite sheet data URL, which callers can save or feed
 * back into a material as `image`.
 */

export const IMPOSTOR_VIEWS = 8;
const VIEW_COLUMNS = 4;
const VIEW_ROWS = 2;
const MAX_VIEW_SIZE = 240;
const MIN_VIEW_SIZE = 64;

export interface ImpostorOptions {
  size?: number;
  elevation?: number;
}

export interface ImpostorResult {
  image?: string;
  width?: number;
  height?: number;
  viewSize?: number;
  views?: number;
  bytes?: number;
  error?: string;
}

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function normalize(v: Vec3): Vec3 {
  const length = Math.hypot(v[0], v[1], v[2]);
  return length < 1e-12 ? [0, 0, 0] : [v[0] / length, v[1] / length, v[2] / length];
}

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function renderView(
  mesh: PolyMesh,
  colors: number[] | undefined,
  base: Vec3,
  centre: Vec3,
  radius: number,
  size: number,
  yawDegrees: number,
  elevationDegrees: number,
): Uint8ClampedArray {
  const pixels = new Uint8ClampedArray(size * size * 4);
  const depth = new Float32Array(size * size).fill(-Infinity);
  const yaw = (yawDegrees * Math.PI) / 180;
  const elevation = (elevationDegrees * Math.PI) / 180;
  const direction: Vec3 = [
    Math.sin(yaw) * Math.cos(elevation),
    Math.sin(elevation),
    Math.cos(yaw) * Math.cos(elevation),
  ];
  const up: Vec3 = [0, 1, 0];
  const right = normalize(cross(up, direction));
  const viewUp = normalize(cross(direction, right));
  const light = normalize([
    direction[0] * 0.6 + up[0] * 0.7 + right[0] * 0.2,
    direction[1] * 0.6 + up[1] * 0.7 + right[1] * 0.2,
    direction[2] * 0.6 + up[2] * 0.7 + right[2] * 0.2,
  ]);
  const extent = radius * 1.02;
  const project = (point: Vec3) => {
    const rel: Vec3 = [point[0] - centre[0], point[1] - centre[1], point[2] - centre[2]];
    const sx = (dot(rel, right) / (2 * extent) + 0.5) * size;
    const sy = (0.5 - dot(rel, viewUp) / (2 * extent)) * size;
    return { sx, sy, depth: dot(rel, direction) };
  };
  for (let i = 0; i + 2 < mesh.indices.length; i += 3) {
    const ia = mesh.indices[i] * 3;
    const ib = mesh.indices[i + 1] * 3;
    const ic = mesh.indices[i + 2] * 3;
    const a: Vec3 = [mesh.positions[ia], mesh.positions[ia + 1], mesh.positions[ia + 2]];
    const b: Vec3 = [mesh.positions[ib], mesh.positions[ib + 1], mesh.positions[ib + 2]];
    const c: Vec3 = [mesh.positions[ic], mesh.positions[ic + 1], mesh.positions[ic + 2]];
    const normal = normalize(cross(
      [b[0] - a[0], b[1] - a[1], b[2] - a[2]],
      [c[0] - a[0], c[1] - a[1], c[2] - a[2]],
    ));
    if (normal[0] === 0 && normal[1] === 0 && normal[2] === 0) continue;
    const pa = project(a);
    const pb = project(b);
    const pc = project(c);
    const denominator = (pb.sy - pc.sy) * (pa.sx - pc.sx) + (pc.sx - pb.sx) * (pa.sy - pc.sy);
    if (Math.abs(denominator) < 1e-9) continue;
    const minX = Math.max(0, Math.floor(Math.min(pa.sx, pb.sx, pc.sx)));
    const maxX = Math.min(size - 1, Math.ceil(Math.max(pa.sx, pb.sx, pc.sx)));
    const minY = Math.max(0, Math.floor(Math.min(pa.sy, pb.sy, pc.sy)));
    const maxY = Math.min(size - 1, Math.ceil(Math.max(pa.sy, pb.sy, pc.sy)));
    let colour = base;
    if (colors && colors.length >= mesh.positions.length) {
      colour = [
        (colors[ia] + colors[ib] + colors[ic]) / 3,
        (colors[ia + 1] + colors[ib + 1] + colors[ic + 1]) / 3,
        (colors[ia + 2] + colors[ib + 2] + colors[ic + 2]) / 3,
      ];
    }
    const shade = 0.35 + 0.65 * Math.abs(dot(normal, light));
    const red = Math.round(Math.min(255, colour[0] * shade * 255));
    const green = Math.round(Math.min(255, colour[1] * shade * 255));
    const blue = Math.round(Math.min(255, colour[2] * shade * 255));
    for (let py = minY; py <= maxY; py += 1) {
      const sampleY = py + 0.5;
      for (let px = minX; px <= maxX; px += 1) {
        const sampleX = px + 0.5;
        const wa = ((pb.sy - pc.sy) * (sampleX - pc.sx) + (pc.sx - pb.sx) * (sampleY - pc.sy)) / denominator;
        const wb = ((pc.sy - pa.sy) * (sampleX - pc.sx) + (pa.sx - pc.sx) * (sampleY - pc.sy)) / denominator;
        const wc = 1 - wa - wb;
        if (wa < -1e-6 || wb < -1e-6 || wc < -1e-6) continue;
        const z = wa * pa.depth + wb * pb.depth + wc * pc.depth;
        const index = py * size + px;
        if (z <= depth[index]) continue;
        depth[index] = z;
        const offset = index * 4;
        pixels[offset] = red;
        pixels[offset + 1] = green;
        pixels[offset + 2] = blue;
        pixels[offset + 3] = 255;
      }
    }
  }
  return pixels;
}

const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function toBase64(bytes: Uint8Array): string {
  let result = "";
  let buffer = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = bytes[i + 1] ?? 0;
    const c = bytes[i + 2] ?? 0;
    const value = (a << 16) | (b << 8) | c;
    buffer +=
      BASE64[(value >> 18) & 63] +
      BASE64[(value >> 12) & 63] +
      (i + 1 < bytes.length ? BASE64[(value >> 6) & 63] : "=") +
      (i + 2 < bytes.length ? BASE64[value & 63] : "=");
    if (buffer.length >= 8192) {
      result += buffer;
      buffer = "";
    }
  }
  return result + buffer;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array, start: number, end: number): number {
  let crc = 0xffffffff;
  for (let i = start; i < end; i += 1) crc = CRC_TABLE[(crc ^ bytes[i]) & 255] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function adler32(bytes: Uint8Array): number {
  let a = 1;
  let b = 0;
  for (let i = 0; i < bytes.length; i += 1) {
    a = (a + bytes[i]) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(12 + data.length);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i += 1) chunk[4 + i] = type.charCodeAt(i);
  chunk.set(data, 8);
  view.setUint32(8 + data.length, crc32(chunk, 4, 8 + data.length));
  return chunk;
}

function zlibStored(raw: Uint8Array): Uint8Array {
  const blocks = Math.ceil(raw.length / 65535) || 1;
  const output = new Uint8Array(2 + blocks * 5 + raw.length + 4);
  output[0] = 0x78;
  output[1] = 0x01;
  let offset = 2;
  for (let i = 0; i < blocks; i += 1) {
    const start = i * 65535;
    const length = Math.min(65535, raw.length - start);
    const final = i === blocks - 1;
    output[offset] = final ? 1 : 0;
    output[offset + 1] = length & 255;
    output[offset + 2] = (length >>> 8) & 255;
    output[offset + 3] = ~length & 255;
    output[offset + 4] = (~length >>> 8) & 255;
    output.set(raw.subarray(start, start + length), offset + 5);
    offset += 5 + length;
  }
  const checksum = adler32(raw);
  output[offset] = (checksum >>> 24) & 255;
  output[offset + 1] = (checksum >>> 16) & 255;
  output[offset + 2] = (checksum >>> 8) & 255;
  output[offset + 3] = checksum & 255;
  return output;
}

function encodePng(width: number, height: number, rgba: Uint8ClampedArray): Uint8Array {
  const stride = width * 4;
  const raw = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0;
    raw.set(rgba.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  }
  const header = new Uint8Array(13);
  const headerView = new DataView(header.buffer);
  headerView.setUint32(0, width);
  headerView.setUint32(4, height);
  header[8] = 8;
  header[9] = 6;
  const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const chunks = [pngChunk("IHDR", header), pngChunk("IDAT", zlibStored(raw)), pngChunk("IEND", new Uint8Array(0))];
  const total = signature.length + chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const png = new Uint8Array(total);
  png.set(signature, 0);
  let offset = signature.length;
  for (const chunk of chunks) {
    png.set(chunk, offset);
    offset += chunk.length;
  }
  return png;
}

export function bakeImpostor(node: SceneNode, options: ImpostorOptions = {}): ImpostorResult {
  if (!node.mesh || !node.mesh.indices.length) return { error: "meshwick_bake_impostor needs a mesh with faces" };
  const world = worldMesh(node);
  if (!world || !world.indices.length) return { error: "meshwick_bake_impostor needs a mesh with faces" };
  const size = Math.round(clampNumber(options.size, MIN_VIEW_SIZE, MAX_VIEW_SIZE, 128));
  const elevation = clampNumber(options.elevation, 0, 45, 12);
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < world.positions.length; i += 3) {
    for (let axis = 0; axis < 3; axis += 1) {
      min[axis] = Math.min(min[axis], world.positions[i + axis]);
      max[axis] = Math.max(max[axis], world.positions[i + axis]);
    }
  }
  const centre: Vec3 = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
  let radius = 0;
  for (let i = 0; i < world.positions.length; i += 3) {
    radius = Math.max(
      radius,
      Math.hypot(world.positions[i] - centre[0], world.positions[i + 1] - centre[1], world.positions[i + 2] - centre[2]),
    );
  }
  if (!(radius > 1e-6)) return { error: "meshwick_bake_impostor needs a mesh with size" };
  const base = hexToRgb(node.material.color);
  const sheetWidth = size * VIEW_COLUMNS;
  const sheetHeight = size * VIEW_ROWS;
  const sheet = new Uint8ClampedArray(sheetWidth * sheetHeight * 4);
  for (let view = 0; view < IMPOSTOR_VIEWS; view += 1) {
    const pixels = renderView(world, world.colors, base, centre, radius, size, view * 45, elevation);
    const column = view % VIEW_COLUMNS;
    const row = Math.floor(view / VIEW_COLUMNS);
    for (let y = 0; y < size; y += 1) {
      const target = ((row * size + y) * sheetWidth + column * size) * 4;
      sheet.set(pixels.subarray(y * size * 4, (y + 1) * size * 4), target);
    }
  }
  const png = encodePng(sheetWidth, sheetHeight, sheet);
  const image = `data:image/png;base64,${toBase64(png)}`;
  return {
    image,
    width: sheetWidth,
    height: sheetHeight,
    viewSize: size,
    views: IMPOSTOR_VIEWS,
    bytes: png.length,
  };
}
