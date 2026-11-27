export const LOWPOLY = [
  "pine",
  "boulder",
  "crystal",
  "hut",
  "hero",
  "sword",
  "axe",
  "shield",
  "boat",
  "fish",
  "bird",
  "stump",
  "cliff",
  "chest",
] as const;

export type LowpolyId = (typeof LOWPOLY)[number];

export type PolyMesh = {
  positions: number[];
  indices: number[];
  /** Optional per-vertex sRGB colour (three floats per vertex). */
  colors?: number[];
  /** Optional per-vertex sculpt mask (one float per vertex): 0 pins, 1 moves freely. */
  mask?: number[];
  /** Optional per-corner UVs (two floats per index). A missing or mismatched array falls back to box projection. */
  uvs?: number[];
};

export const MAX_POLY_VERTICES = 6000;
export const MAX_POLY_TRIANGLES = 8000;

const VERT_CAP = MAX_POLY_VERTICES;
const TRI_CAP = MAX_POLY_TRIANGLES;

export function isLowpoly(value: string): value is LowpolyId {
  return (LOWPOLY as readonly string[]).includes(value);
}

export function lowpolyTris(id: string): number {
  const mesh = PRESETS[id as LowpolyId];
  return mesh ? mesh.indices.length / 3 : 0;
}

export function lowpolyMesh(id: string): PolyMesh {
  return PRESETS[id as LowpolyId] ?? PRESETS.crystal;
}

type Look = { color: string; texture?: string; metalness?: number; roughness?: number };

export const LOWPOLY_LOOK: Record<LowpolyId, Look> = {
  pine: { color: "#2f6b3c", roughness: 0.86 },
  boulder: { color: "#8a8178", texture: "stone", roughness: 0.92 },
  crystal: { color: "#b7e6ee", roughness: 0.16, metalness: 0.04 },
  hut: { color: "#a67c52", texture: "wood", roughness: 0.84 },
  hero: { color: "#3f6484", roughness: 0.72 },
  sword: { color: "#c5ccd1", texture: "metal", metalness: 0.82, roughness: 0.28 },
  axe: { color: "#8d8478", texture: "metal", metalness: 0.55, roughness: 0.42 },
  shield: { color: "#8c4a32", texture: "wood", roughness: 0.7 },
  boat: { color: "#6d4a30", texture: "planks", roughness: 0.78 },
  fish: { color: "#c4784a", roughness: 0.45 },
  bird: { color: "#d9d3c7", roughness: 0.62 },
  stump: { color: "#6a432c", texture: "wood", roughness: 0.88 },
  cliff: { color: "#7a756f", texture: "stone", roughness: 0.94 },
  chest: { color: "#8a5a32", texture: "planks", roughness: 0.74 },
};

class B {
  positions: number[] = [];
  indices: number[] = [];

  v(x: number, y: number, z: number): number {
    const id = this.positions.length / 3;
    this.positions.push(x, y, z);
    return id;
  }

  tri(a: number, b: number, c: number) {
    this.indices.push(a, b, c);
  }

  quad(a: number, b: number, c: number, d: number) {
    this.tri(a, b, c);
    this.tri(a, c, d);
  }

  done(): PolyMesh {
    return { positions: this.positions, indices: this.indices };
  }
}

function seal(mesh: PolyMesh): PolyMesh {
  const p = mesh.positions;
  let cx = 0;
  let cy = 0;
  let cz = 0;
  const n = p.length / 3 || 1;
  for (let i = 0; i < p.length; i += 3) {
    cx += p[i];
    cy += p[i + 1];
    cz += p[i + 2];
  }
  cx /= n;
  cy /= n;
  cz /= n;
  const indices = mesh.indices.slice();
  for (let t = 0; t < indices.length; t += 3) {
    const ia = indices[t] * 3;
    const ib = indices[t + 1] * 3;
    const ic = indices[t + 2] * 3;
    const abx = p[ib] - p[ia];
    const aby = p[ib + 1] - p[ia + 1];
    const abz = p[ib + 2] - p[ia + 2];
    const acx = p[ic] - p[ia];
    const acy = p[ic + 1] - p[ia + 1];
    const acz = p[ic + 2] - p[ia + 2];
    const nx = aby * acz - abz * acy;
    const ny = abz * acx - abx * acz;
    const nz = abx * acy - aby * acx;
    const vx = (p[ia] + p[ib] + p[ic]) / 3 - cx;
    const vy = (p[ia + 1] + p[ib + 1] + p[ic + 1]) / 3 - cy;
    const vz = (p[ia + 2] + p[ib + 2] + p[ic + 2]) / 3 - cz;
    if (nx * vx + ny * vy + nz * vz < 0) {
      const tmp = indices[t + 1];
      indices[t + 1] = indices[t + 2];
      indices[t + 2] = tmp;
    }
  }
  return { positions: p, indices };
}

export function sitMesh(mesh: PolyMesh): PolyMesh {
  let minY = Infinity;
  for (let i = 1; i < mesh.positions.length; i += 3) minY = Math.min(minY, mesh.positions[i]);
  if (!Number.isFinite(minY) || Math.abs(minY) < 1e-4) return mesh;
  const positions = mesh.positions.slice();
  for (let i = 1; i < positions.length; i += 3) positions[i] -= minY;
  return {
    positions,
    indices: mesh.indices,
    ...(mesh.colors ? { colors: mesh.colors } : {}),
    ...(mesh.mask ? { mask: mesh.mask } : {}),
  };
}

function merge(parts: PolyMesh[]): PolyMesh {
  const positions: number[] = [];
  const indices: number[] = [];
  for (const part of parts) {
    const offset = positions.length / 3;
    for (const n of part.positions) positions.push(n);
    for (const index of part.indices) indices.push(index + offset);
  }
  return { positions, indices };
}

function boxMesh(cx: number, bottom: number, cz: number, w: number, h: number, d: number): PolyMesh {
  const b = new B();
  const x0 = cx - w / 2;
  const x1 = cx + w / 2;
  const y0 = bottom;
  const y1 = bottom + h;
  const z0 = cz - d / 2;
  const z1 = cz + d / 2;
  const v = [
    b.v(x0, y0, z0),
    b.v(x1, y0, z0),
    b.v(x1, y1, z0),
    b.v(x0, y1, z0),
    b.v(x0, y0, z1),
    b.v(x1, y0, z1),
    b.v(x1, y1, z1),
    b.v(x0, y1, z1),
  ];
  b.quad(v[4], v[5], v[6], v[7]);
  b.quad(v[1], v[0], v[3], v[2]);
  b.quad(v[5], v[1], v[2], v[6]);
  b.quad(v[0], v[4], v[7], v[3]);
  b.quad(v[3], v[7], v[6], v[2]);
  b.quad(v[0], v[1], v[5], v[4]);
  return seal(b.done());
}

function coneShell(sides: number, y0: number, y1: number, r0: number, r1: number): PolyMesh {
  const b = new B();
  const ring = (y: number, r: number) => {
    const ids: number[] = [];
    for (let i = 0; i < sides; i += 1) {
      const a = (i / sides) * Math.PI * 2;
      ids.push(b.v(Math.cos(a) * r, y, Math.sin(a) * r));
    }
    return ids;
  };
  const bot = r0 > 0.001 ? ring(y0, r0) : [];
  const top = r1 > 0.001 ? ring(y1, r1) : [];
  const apexT = r1 <= 0.001 ? b.v(0, y1, 0) : -1;
  if (bot.length && top.length) {
    for (let i = 0; i < sides; i += 1) {
      const j = (i + 1) % sides;
      b.quad(bot[i], bot[j], top[j], top[i]);
    }
  } else if (bot.length && apexT >= 0) {
    for (let i = 0; i < sides; i += 1) b.tri(bot[i], bot[(i + 1) % sides], apexT);
  }
  if (bot.length) {
    const c = b.v(0, y0, 0);
    for (let i = 0; i < sides; i += 1) b.tri(c, bot[(i + 1) % sides], bot[i]);
  }
  if (top.length) {
    const c = b.v(0, y1, 0);
    for (let i = 0; i < sides; i += 1) b.tri(c, top[i], top[(i + 1) % sides]);
  }
  return seal(b.done());
}

function roofMesh(x0: number, x1: number, z0: number, z1: number, y0: number, y1: number): PolyMesh {
  const b = new B();
  const mid = (z0 + z1) / 2;
  const a = b.v(x0, y0, z0);
  const c = b.v(x0, y0, z1);
  const e = b.v(x0, y1, mid);
  const d = b.v(x1, y0, z0);
  const f = b.v(x1, y0, z1);
  const g = b.v(x1, y1, mid);
  b.tri(a, e, c);
  b.tri(d, f, g);
  b.quad(a, d, g, e);
  b.quad(c, e, g, f);
  b.quad(a, c, f, d);
  return seal(b.done());
}

function icosaRock(): PolyMesh {
  const t = (1 + Math.sqrt(5)) / 2;
  const raw: [number, number, number][] = [
    [-1, t, 0],
    [1, t, 0],
    [-1, -t, 0],
    [1, -t, 0],
    [0, -1, t],
    [0, 1, t],
    [0, -1, -t],
    [0, 1, -t],
    [t, 0, -1],
    [t, 0, 1],
    [-t, 0, -1],
    [-t, 0, 1],
  ];
  const jitter = [1.05, 0.84, 1.18, 0.9, 1.22, 0.76, 1.08, 0.88, 1.14, 0.8, 1.02, 0.94];
  const b = new B();
  const ids = raw.map(([x, y, z], i) => {
    const len = Math.hypot(x, y, z);
    const s = 0.62 * jitter[i];
    return b.v((x / len) * s * 1.28, (y / len) * s * 0.7 + 0.5, (z / len) * s);
  });
  const faces = [
    [0, 11, 5],
    [0, 5, 1],
    [0, 1, 7],
    [0, 7, 10],
    [0, 10, 11],
    [1, 5, 9],
    [5, 11, 4],
    [11, 10, 2],
    [10, 7, 6],
    [7, 1, 8],
    [3, 9, 4],
    [3, 4, 2],
    [3, 2, 6],
    [3, 6, 8],
    [3, 8, 9],
    [4, 9, 5],
    [2, 4, 11],
    [6, 2, 10],
    [8, 6, 7],
    [9, 8, 1],
  ];
  for (const [a, c, d] of faces) b.tri(ids[a], ids[c], ids[d]);
  return seal(b.done());
}

function shieldMesh(): PolyMesh {
  const b = new B();
  const ring = (z: number) => {
    const pts: [number, number][] = [
      [0, 1.02],
      [-0.36, 0.74],
      [-0.3, 0.32],
      [0, 0.02],
      [0.3, 0.32],
      [0.36, 0.74],
    ];
    return pts.map(([x, y]) => b.v(x, y, z));
  };
  const front = ring(0.045);
  const back = ring(-0.015);
  const n = front.length;
  for (let i = 0; i < n; i += 1) {
    const j = (i + 1) % n;
    b.quad(front[i], front[j], back[j], back[i]);
  }
  const cf = b.v(0, 0.55, 0.045);
  const cb = b.v(0, 0.55, -0.015);
  for (let i = 0; i < n; i += 1) {
    const j = (i + 1) % n;
    b.tri(cf, front[i], front[j]);
    b.tri(cb, back[j], back[i]);
  }
  return merge([seal(b.done()), boxMesh(0, 0.48, 0.05, 0.14, 0.14, 0.06)]);
}

function boatMesh(): PolyMesh {
  const b = new B();
  const keelA = b.v(-0.58, 0.04, 0);
  const keelB = b.v(0.12, 0.02, 0);
  const bow = b.v(0.78, 0.16, 0);
  const sternL = b.v(-0.62, 0.3, 0.24);
  const sternR = b.v(-0.62, 0.3, -0.24);
  const midL = b.v(0.02, 0.32, 0.3);
  const midR = b.v(0.02, 0.32, -0.3);
  b.tri(keelA, keelB, sternL);
  b.tri(keelA, sternR, keelB);
  b.tri(keelB, midL, sternL);
  b.tri(keelB, sternR, midR);
  b.tri(keelB, bow, midL);
  b.tri(keelB, midR, bow);
  b.quad(sternL, midL, midR, sternR);
  b.tri(midL, bow, midR);
  b.tri(sternL, sternR, keelA);
  return seal(b.done());
}

function fishMesh(): PolyMesh {
  const b = new B();
  const nose = b.v(0.42, 0.16, 0);
  const tail = b.v(-0.28, 0.15, 0);
  const top = b.v(0.02, 0.3, 0);
  const bot = b.v(0.04, 0.02, 0);
  const left = b.v(0.04, 0.15, 0.12);
  const right = b.v(0.04, 0.15, -0.12);
  b.tri(top, nose, left);
  b.tri(top, right, nose);
  b.tri(top, left, tail);
  b.tri(top, tail, right);
  b.tri(bot, left, nose);
  b.tri(bot, nose, right);
  b.tri(bot, tail, left);
  b.tri(bot, right, tail);
  return merge([
    seal(b.done()),
    boxMesh(-0.38, 0.08, 0, 0.16, 0.18, 0.02),
    boxMesh(0.02, 0.3, 0, 0.12, 0.08, 0.02),
  ]);
}

function wedgeMesh(w: number, h: number, d: number): PolyMesh {
  const b = new B();
  const x0 = -w / 2;
  const x1 = w / 2;
  const z0 = -d / 2;
  const z1 = d / 2;
  const bl0 = b.v(x0, 0, z0);
  const br0 = b.v(x1, 0, z0);
  const bl1 = b.v(x0, 0, z1);
  const br1 = b.v(x1, 0, z1);
  const tl0 = b.v(x0, h, z0);
  const tr0 = b.v(x1, h, z0);
  const tl1 = b.v(x0, h * 0.16, z1);
  const tr1 = b.v(x1, h * 0.16, z1);
  b.quad(bl0, br0, br1, bl1);
  b.quad(tl0, tl1, tr1, tr0);
  b.quad(bl0, bl1, tl1, tl0);
  b.quad(br1, br0, tr0, tr1);
  b.quad(bl0, tl0, tr0, br0);
  b.quad(bl1, br1, tr1, tl1);
  return seal(b.done());
}

function build(parts: PolyMesh[]): PolyMesh {
  return sitMesh(merge(parts));
}

const PRESETS: Record<LowpolyId, PolyMesh> = {
  pine: build([
    coneShell(5, 0, 0.48, 0.14, 0.09),
    coneShell(6, 0.4, 1.05, 0.58, 0.05),
    coneShell(6, 0.82, 1.42, 0.44, 0.04),
    coneShell(6, 1.16, 1.78, 0.28, 0),
  ]),
  boulder: sitMesh(icosaRock()),
  crystal: build([coneShell(6, 0, 0.16, 0.2, 0.28), coneShell(6, 0.14, 1.2, 0.28, 0)]),
  hut: build([
    boxMesh(0, 0, 0, 1.05, 0.72, 0.86),
    roofMesh(-0.62, 0.62, -0.52, 0.52, 0.66, 1.16),
    boxMesh(0.28, 0.92, -0.16, 0.16, 0.36, 0.16),
  ]),
  hero: build([
    boxMesh(0, 0.62, 0, 0.4, 0.34, 0.22),
    boxMesh(0, 0.94, 0, 0.46, 0.36, 0.24),
    boxMesh(0, 1.32, 0, 0.26, 0.26, 0.24),
    boxMesh(0, 1.56, 0, 0.28, 0.1, 0.28),
    boxMesh(-0.1, 0, 0, 0.14, 0.64, 0.14),
    boxMesh(0.1, 0, 0, 0.14, 0.64, 0.14),
    boxMesh(-0.1, 0, 0.05, 0.16, 0.08, 0.22),
    boxMesh(0.1, 0, 0.05, 0.16, 0.08, 0.22),
    boxMesh(-0.32, 0.78, 0, 0.12, 0.5, 0.12),
    boxMesh(0.32, 0.78, 0, 0.12, 0.5, 0.12),
  ]),
  sword: build([
    boxMesh(0, 0.08, 0, 0.08, 0.08, 0.08),
    boxMesh(0, 0.16, 0, 0.05, 0.2, 0.05),
    boxMesh(0, 0.36, 0, 0.32, 0.045, 0.06),
    boxMesh(0, 0.4, 0, 0.07, 0.92, 0.02),
  ]),
  axe: build([
    boxMesh(0, 0, 0, 0.07, 1.05, 0.07),
    boxMesh(0.14, 0.86, 0, 0.32, 0.2, 0.07),
    boxMesh(0.26, 0.74, 0, 0.14, 0.08, 0.05),
  ]),
  shield: sitMesh(shieldMesh()),
  boat: sitMesh(boatMesh()),
  fish: sitMesh(fishMesh()),
  bird: build([
    boxMesh(0, 0.16, 0, 0.34, 0.2, 0.2),
    boxMesh(0.22, 0.26, 0, 0.16, 0.14, 0.14),
    boxMesh(0.32, 0.28, 0, 0.1, 0.04, 0.04),
    boxMesh(-0.22, 0.24, 0, 0.14, 0.06, 0.08),
    boxMesh(0.02, 0.28, 0.2, 0.3, 0.035, 0.18),
    boxMesh(0.02, 0.28, -0.2, 0.3, 0.035, 0.18),
    boxMesh(-0.04, 0, 0.05, 0.035, 0.16, 0.035),
    boxMesh(-0.04, 0, -0.05, 0.035, 0.16, 0.035),
  ]),
  stump: build([
    coneShell(6, 0, 0.4, 0.32, 0.28),
    boxMesh(0.24, 0, 0.16, 0.26, 0.08, 0.14),
    boxMesh(-0.2, 0, -0.14, 0.2, 0.07, 0.12),
  ]),
  cliff: build([wedgeMesh(1.7, 1.2, 1.15), boxMesh(0.28, 0, 0.22, 0.48, 0.32, 0.36)]),
  chest: build([
    boxMesh(0, 0, 0, 0.82, 0.48, 0.5),
    boxMesh(0, 0.48, -0.02, 0.88, 0.16, 0.54),
    boxMesh(0, 0.36, 0.26, 0.08, 0.1, 0.04),
  ]),
};

function clampCoord(value: number): number {
  return Math.min(8, Math.max(-8, value));
}

function parseArrays(vertices: unknown, faces: unknown): PolyMesh | undefined {
  const positions: number[] = [];
  if (!Array.isArray(vertices) || vertices.length === 0) return undefined;
  if (Array.isArray(vertices[0])) {
    for (const row of vertices.slice(0, VERT_CAP)) {
      if (!Array.isArray(row) || row.length < 3) return undefined;
      const x = Number(row[0]);
      const y = Number(row[1]);
      const z = Number(row[2]);
      if (![x, y, z].every(Number.isFinite)) return undefined;
      positions.push(clampCoord(x), clampCoord(y), clampCoord(z));
    }
  } else {
    const flat = vertices.slice(0, VERT_CAP * 3).map(Number);
    if (flat.length < 9 || flat.length % 3 !== 0 || flat.some((n) => !Number.isFinite(n))) return undefined;
    for (let i = 0; i < flat.length; i += 3) positions.push(clampCoord(flat[i]), clampCoord(flat[i + 1]), clampCoord(flat[i + 2]));
  }
  const vertCount = positions.length / 3;
  const indices: number[] = [];
  const push = (a: number, b: number, c: number) => {
    if (a < 0 || b < 0 || c < 0 || a >= vertCount || b >= vertCount || c >= vertCount) return;
    if (a === b || b === c || a === c) return;
    indices.push(a, b, c);
  };
  if (!Array.isArray(faces)) return undefined;
  if (faces.length && Array.isArray(faces[0])) {
    for (const row of faces.slice(0, TRI_CAP)) {
      if (!Array.isArray(row) || row.length < 3) continue;
      push(row[0] | 0, row[1] | 0, row[2] | 0);
    }
  } else {
    const flat = faces.slice(0, TRI_CAP * 3);
    for (let i = 0; i + 2 < flat.length; i += 3) push(Number(flat[i]) | 0, Number(flat[i + 1]) | 0, Number(flat[i + 2]) | 0);
  }
  if (indices.length < 3) return undefined;
  return { positions, indices };
}

function parseColors(value: unknown, vertexCount: number): number[] | undefined {
  if (!Array.isArray(value) || value.length !== vertexCount * 3) return undefined;
  const colors: number[] = [];
  for (const item of value) {
    const n = Number(item);
    if (!Number.isFinite(n)) return undefined;
    colors.push(Math.min(1, Math.max(0, n)));
  }
  return colors;
}

function parseUvs(value: unknown, cornerCount: number): number[] | undefined {
  if (!Array.isArray(value) || value.length !== cornerCount * 2) return undefined;
  const uvs: number[] = [];
  for (const item of value) {
    const n = Number(item);
    if (!Number.isFinite(n)) return undefined;
    uvs.push(Math.min(64, Math.max(-64, n)));
  }
  return uvs;
}

function parseMask(value: unknown, vertexCount: number): number[] | undefined {
  if (!Array.isArray(value) || value.length !== vertexCount) return undefined;
  const mask: number[] = [];
  for (const item of value) {
    const n = Number(item);
    if (!Number.isFinite(n)) return undefined;
    mask.push(Math.min(1, Math.max(0, n)));
  }
  return mask;
}

export function sanitizeMesh(value: unknown): PolyMesh | undefined {
  if (!value || typeof value !== "object") return undefined;
  const raw = value as { positions?: unknown; indices?: unknown; colors?: unknown; mask?: unknown; uvs?: unknown };
  const mesh = parseArrays(raw.positions, raw.indices);
  if (!mesh) return undefined;
  const vertexCount = mesh.positions.length / 3;
  const colors = parseColors(raw.colors, vertexCount);
  const mask = parseMask(raw.mask, vertexCount);
  const uvs = parseUvs(raw.uvs, mesh.indices.length);
  const seated = sitMesh(mesh);
  return {
    ...seated,
    ...(colors ? { colors } : {}),
    ...(mask ? { mask } : {}),
    ...(uvs ? { uvs } : {}),
  };
}

export function parseCustomMesh(vertices: unknown, faces: unknown): PolyMesh | null {
  const mesh = parseArrays(vertices, faces);
  return mesh ? sitMesh(mesh) : null;
}

/** sRGB floats to the linear values three and glTF expect in COLOR_0. */
export function linearizeColors(colors: ArrayLike<number>): Float32Array {
  const out = new Float32Array(colors.length);
  for (let i = 0; i < colors.length; i += 1) {
    const value = colors[i] ?? 0;
    out[i] = value <= 0.04045 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4);
  }
  return out;
}

export function facetMesh(mesh: PolyMesh): {
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  colors: Float32Array | null;
} {
  const src = mesh.positions;
  const idx = mesh.indices;
  const positions = new Float32Array(idx.length * 3);
  const normals = new Float32Array(idx.length * 3);
  const uvs = new Float32Array(idx.length * 2);
  const sourceColors = mesh.colors && mesh.colors.length >= src.length ? mesh.colors : null;
  const colors = sourceColors ? new Float32Array(idx.length * 3) : null;
  const sourceUvs = mesh.uvs && mesh.uvs.length === idx.length * 2 ? mesh.uvs : null;
  let w = 0;
  let uvi = 0;
  for (let t = 0; t < idx.length; t += 3) {
    const ia = idx[t] * 3;
    const ib = idx[t + 1] * 3;
    const ic = idx[t + 2] * 3;
    const ax = src[ia];
    const ay = src[ia + 1];
    const az = src[ia + 2];
    const bx = src[ib];
    const by = src[ib + 1];
    const bz = src[ib + 2];
    const cx = src[ic];
    const cy = src[ic + 1];
    const cz = src[ic + 2];
    const abx = bx - ax;
    const aby = by - ay;
    const abz = bz - az;
    const acx = cx - ax;
    const acy = cy - ay;
    const acz = cz - az;
    let nx = aby * acz - abz * acy;
    let ny = abz * acx - abx * acz;
    let nz = abx * acy - aby * acx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len;
    ny /= len;
    nz /= len;
    const axn = Math.abs(nx);
    const ayn = Math.abs(ny);
    const azn = Math.abs(nz);
    const project = (x: number, y: number, z: number): [number, number] => {
      if (ayn >= axn && ayn >= azn) return [x, z];
      if (axn >= azn) return [z, y];
      return [x, y];
    };
    const corners = [ax, ay, az, bx, by, bz, cx, cy, cz];
    for (let k = 0; k < 9; k += 3) {
      positions[w] = corners[k];
      positions[w + 1] = corners[k + 1];
      positions[w + 2] = corners[k + 2];
      normals[w] = nx;
      normals[w + 1] = ny;
      normals[w + 2] = nz;
      const corner = t + k / 3;
      if (sourceUvs) {
        uvs[uvi] = sourceUvs[corner * 2];
        uvs[uvi + 1] = sourceUvs[corner * 2 + 1];
      } else {
        const [u, v] = project(corners[k], corners[k + 1], corners[k + 2]);
        uvs[uvi] = u;
        uvs[uvi + 1] = v;
      }
      if (colors && sourceColors) {
        const base = idx[t + k / 3] * 3;
        colors[w] = sourceColors[base];
        colors[w + 1] = sourceColors[base + 1];
        colors[w + 2] = sourceColors[base + 2];
      }
      w += 3;
      uvi += 2;
    }
  }
  return { positions, normals, uvs, colors };
}
