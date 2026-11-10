import type { PolyMesh } from "./lowpoly";
import type { RigBone, RigWeightOverride } from "./types";

export const CHARACTERS = ["soldier"] as const;
export type CharacterId = (typeof CHARACTERS)[number];

export function isCharacter(value: string): value is CharacterId {
  return (CHARACTERS as readonly string[]).includes(value);
}

const BASE_HEIGHT = 1.8;

/** Bone ids double as weight owners while the mesh is assembled. */
const HIPS = "hips";
const SPINE = "spine";
const HEAD = "head";
const ARM_L = "armL";
const FOREARM_L = "forearmL";
const ARM_R = "armR";
const FOREARM_R = "forearmR";
const THIGH_L = "thighL";
const SHIN_L = "shinL";
const THIGH_R = "thighR";
const SHIN_R = "shinR";

const OLIVE = "#5a6444";
const OLIVE_DARK = "#46503a";
const GEAR = "#343a2c";
const PANTS = "#4d573f";
const WEBBING = "#7d7650";
const HELMET = "#4a543c";
const SKIN = "#b8875f";
const BOOT = "#2b2c27";
const METAL = "#8a9096";
const GLASS = "#25333b";
const WOOD = "#6d4a2e";
const PATCH = "#ab4438";

const rgbCache = new Map<string, [number, number, number]>();

function rgb(hex: string): [number, number, number] {
  const cached = rgbCache.get(hex);
  if (cached) return cached;
  const m = hex.replace("#", "");
  const value: [number, number, number] = [
    parseInt(m.slice(0, 2), 16) / 255,
    parseInt(m.slice(2, 4), 16) / 255,
    parseInt(m.slice(4, 6), 16) / 255,
  ];
  rgbCache.set(hex, value);
  return value;
}

type Place = { px: number; py: number; pz: number; rx: number; ry: number; rz: number };

const NO_PLACE: Place = { px: 0, py: 0, pz: 0, rx: 0, ry: 0, rz: 0 };

/**
 * Tiny non-indexed-friendly builder: every part is pushed with a colour and a
 * bone id, triangles are turned outward against the part centroid, and the
 * final weight overrides follow facetMesh's triangle order.
 */
class Body {
  positions: number[] = [];
  colors: number[] = [];
  indices: number[] = [];
  owners: string[] = [];

  private color: [number, number, number] = [1, 1, 1];
  private owner = HIPS;
  private place: Place = NO_PLACE;

  paint(color: string, owner: string) {
    this.color = rgb(color);
    this.owner = owner;
  }

  rotated(px: number, py: number, pz: number, rz: number, fn: () => void) {
    this.place = { px, py, pz, rx: 0, ry: 0, rz };
    try {
      fn();
    } finally {
      this.place = NO_PLACE;
    }
  }

  v(x: number, y: number, z: number): number {
    const { px, py, pz, rx, ry, rz } = this.place;
    let dx = x - px;
    let dy = y - py;
    let dz = z - pz;
    if (rx) {
      const c = Math.cos(rx);
      const s = Math.sin(rx);
      const ny = dy * c - dz * s;
      dz = dy * s + dz * c;
      dy = ny;
    }
    if (ry) {
      const c = Math.cos(ry);
      const s = Math.sin(ry);
      const nx = dx * c + dz * s;
      dz = -dx * s + dz * c;
      dx = nx;
    }
    if (rz) {
      const c = Math.cos(rz);
      const s = Math.sin(rz);
      const nx = dx * c - dy * s;
      dy = dx * s + dy * c;
      dx = nx;
    }
    const id = this.positions.length / 3;
    this.positions.push(dx + px, dy + py, dz + pz);
    this.colors.push(this.color[0], this.color[1], this.color[2]);
    this.owners.push(this.owner);
    return id;
  }

  tri(a: number, b: number, c: number) {
    this.indices.push(a, b, c);
  }

  quad(a: number, b: number, c: number, d: number) {
    this.tri(a, b, c);
    this.tri(a, c, d);
  }

  private part(fn: () => void) {
    const from = this.positions.length / 3;
    const triFrom = this.indices.length / 3;
    fn();
    const count = this.positions.length / 3 - from;
    if (count < 3) return;
    let cx = 0;
    let cy = 0;
    let cz = 0;
    for (let i = from * 3; i < this.positions.length; i += 3) {
      cx += this.positions[i];
      cy += this.positions[i + 1];
      cz += this.positions[i + 2];
    }
    cx /= count;
    cy /= count;
    cz /= count;
    const p = this.positions;
    for (let t = triFrom * 3; t < this.indices.length; t += 3) {
      const ia = this.indices[t] * 3;
      const ib = this.indices[t + 1] * 3;
      const ic = this.indices[t + 2] * 3;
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
        const tmp = this.indices[t + 1];
        this.indices[t + 1] = this.indices[t + 2];
        this.indices[t + 2] = tmp;
      }
    }
  }

  /** Tapered vertical block between two rectangles at y0 and y1. */
  frustum(
    cx: number,
    y0: number,
    y1: number,
    cz: number,
    w0: number,
    d0: number,
    w1: number,
    d1: number,
    color: string,
    owner: string,
  ) {
    this.paint(color, owner);
    this.part(() => {
      const bx0 = cx - w0 / 2;
      const bx1 = cx + w0 / 2;
      const bz0 = cz - d0 / 2;
      const bz1 = cz + d0 / 2;
      const tx0 = cx - w1 / 2;
      const tx1 = cx + w1 / 2;
      const tz0 = cz - d1 / 2;
      const tz1 = cz + d1 / 2;
      const v = [
        this.v(bx0, y0, bz0),
        this.v(bx1, y0, bz0),
        this.v(bx1, y0, bz1),
        this.v(bx0, y0, bz1),
        this.v(tx0, y1, tz0),
        this.v(tx1, y1, tz0),
        this.v(tx1, y1, tz1),
        this.v(tx0, y1, tz1),
      ];
      this.quad(v[0], v[1], v[2], v[3]);
      this.quad(v[4], v[7], v[6], v[5]);
      this.quad(v[0], v[4], v[5], v[1]);
      this.quad(v[1], v[5], v[6], v[2]);
      this.quad(v[2], v[6], v[7], v[3]);
      this.quad(v[3], v[7], v[4], v[0]);
    });
  }

  box(cx: number, y0: number, cz: number, w: number, h: number, d: number, color: string, owner: string) {
    this.frustum(cx, y0, y0 + h, cz, w, d, w, d, color, owner);
  }

  ellipsoid(
    cx: number,
    cy: number,
    cz: number,
    rx: number,
    ry: number,
    rz: number,
    sides: number,
    rings: number,
    color: string,
    owner: string,
  ) {
    this.paint(color, owner);
    this.part(() => {
      const rows: number[][] = [];
      for (let i = 0; i <= rings; i += 1) {
        const lat = -Math.PI / 2 + (Math.PI * i) / rings;
        const y = cy + Math.sin(lat) * ry;
        const radius = Math.cos(lat);
        if (radius <= 0.0001) {
          rows.push([this.v(cx, y, cz)]);
          continue;
        }
        const row: number[] = [];
        for (let j = 0; j < sides; j += 1) {
          const a = (j / sides) * Math.PI * 2;
          row.push(this.v(cx + Math.cos(a) * rx * radius, y, cz + Math.sin(a) * rz * radius));
        }
        rows.push(row);
      }
      for (let i = 0; i < rings; i += 1) {
        const a = rows[i];
        const b = rows[i + 1];
        if (a.length === 1) {
          for (let j = 0; j < sides; j += 1) this.tri(a[0], b[j], b[(j + 1) % sides]);
        } else if (b.length === 1) {
          for (let j = 0; j < sides; j += 1) this.tri(a[j], a[(j + 1) % sides], b[0]);
        } else {
          for (let j = 0; j < sides; j += 1) this.quad(a[j], a[(j + 1) % sides], b[(j + 1) % sides], b[j]);
        }
      }
    });
  }

  /** Closed upper half of an ellipsoid, for helmets and caps. */
  dome(
    cx: number,
    cy: number,
    cz: number,
    rx: number,
    ry: number,
    rz: number,
    sides: number,
    rings: number,
    color: string,
    owner: string,
  ) {
    this.paint(color, owner);
    this.part(() => {
      const rows: number[][] = [];
      for (let i = 0; i <= rings; i += 1) {
        const lat = (Math.PI / 2) * (i / rings);
        const y = cy + Math.sin(lat) * ry;
        const radius = Math.cos(lat);
        if (radius <= 0.0001) {
          rows.push([this.v(cx, y, cz)]);
          continue;
        }
        const row: number[] = [];
        for (let j = 0; j < sides; j += 1) {
          const a = (j / sides) * Math.PI * 2;
          row.push(this.v(cx + Math.cos(a) * rx * radius, y, cz + Math.sin(a) * rz * radius));
        }
        rows.push(row);
      }
      const rim = rows[0];
      const center = this.v(cx, cy, cz);
      for (let j = 0; j < sides; j += 1) this.tri(center, rim[j], rim[(j + 1) % sides]);
      for (let i = 0; i < rings; i += 1) {
        const a = rows[i];
        const b = rows[i + 1];
        if (b.length === 1) {
          for (let j = 0; j < sides; j += 1) this.tri(a[j], a[(j + 1) % sides], b[0]);
        } else {
          for (let j = 0; j < sides; j += 1) this.quad(a[j], a[(j + 1) % sides], b[(j + 1) % sides], b[j]);
        }
      }
    });
  }
}

export type CharacterBuild = {
  mesh: PolyMesh;
  bones: RigBone[];
  weightOverrides: RigWeightOverride[];
};

function reach(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

/**
 * A single skinned humanoid: helmet, goggles, webbing, pouches, pack, boots and
 * a slung rifle, all in one vertex-coloured mesh with an 11-bone skeleton.
 * `height` is metres from boot sole to helmet crown; `build` scales the body
 * sideways (1 = default, 0.8 slim, 1.2 heavy).
 */
export function buildCharacter(options: { height?: number; build?: number } = {}): CharacterBuild {
  const height = reach(options.height, 1.2, 2.4, BASE_HEIGHT);
  const build = reach(options.build, 0.7, 1.4, 1);
  const s = height / BASE_HEIGHT;
  const w = build;
  const body = new Body();

  // Torso: pelvis, belt, tapered chest.
  body.frustum(0, 0.84 * s, 1.02 * s, 0, 0.34 * s * w, 0.22 * s * w, 0.34 * s * w, 0.22 * s * w, OLIVE, HIPS);
  body.box(0, 1.0 * s, 0, 0.36 * s * w, 0.07 * s, 0.25 * s * w, GEAR, HIPS);
  body.box(0.17 * s * w, 0.99 * s, -0.05 * s * w, 0.08 * s * w, 0.13 * s, 0.1 * s * w, GEAR, HIPS);
  body.frustum(0, 1.05 * s, 1.22 * s, 0, 0.33 * s * w, 0.21 * s * w, 0.37 * s * w, 0.22 * s * w, OLIVE, SPINE);
  body.frustum(0, 1.22 * s, 1.39 * s, 0, 0.37 * s * w, 0.22 * s * w, 0.41 * s * w, 0.23 * s * w, OLIVE, SPINE);

  // Chest rig, shoulder straps, pouches and pack.
  body.box(0, 1.11 * s, 0.11 * s * w, 0.3 * s * w, 0.29 * s, 0.07 * s * w, GEAR, SPINE);
  body.box(-0.115 * s * w, 1.36 * s, 0, 0.09 * s * w, 0.05 * s, 0.29 * s * w, WEBBING, SPINE);
  body.box(0.115 * s * w, 1.36 * s, 0, 0.09 * s * w, 0.05 * s, 0.29 * s * w, WEBBING, SPINE);
  for (const offset of [-0.1, 0, 0.1]) {
    body.box(offset * s * w, 1.16 * s, 0.17 * s * w, 0.07 * s * w, 0.1 * s, 0.06 * s * w, WEBBING, SPINE);
  }
  body.box(-0.19 * s * w, 1.08 * s, -0.02 * s * w, 0.06 * s * w, 0.12 * s, 0.1 * s * w, GEAR, SPINE);
  body.box(0, 1.14 * s, -0.22 * s * w, 0.3 * s * w, 0.26 * s, 0.16 * s * w, GEAR, SPINE);
  body.box(0.14 * s * w, 1.38 * s, -0.23 * s * w, 0.014 * s, 0.42 * s, 0.014 * s, METAL, SPINE);

  // Collar, neck, head, helmet, goggles.
  body.box(0, 1.38 * s, 0, 0.19 * s * w, 0.08 * s, 0.18 * s * w, OLIVE_DARK, SPINE);
  body.box(0, 1.44 * s, 0, 0.09 * s * w, 0.09 * s, 0.09 * s * w, SKIN, HEAD);
  body.ellipsoid(0, 1.63 * s, 0.005 * s * w, 0.105 * s * w, 0.115 * s, 0.105 * s * w, 6, 3, SKIN, HEAD);
  body.dome(0, 1.645 * s, 0.005 * s * w, 0.126 * s * w, 0.13 * s, 0.126 * s * w, 7, 2, HELMET, HEAD);
  body.box(0, 1.658 * s, 0.02 * s * w, 0.235 * s * w, 0.022 * s, 0.255 * s * w, HELMET, HEAD);
  body.box(0, 1.652 * s, 0.09 * s * w, 0.18 * s * w, 0.042 * s, 0.045 * s * w, GLASS, HEAD);

  // Arms.
  for (const side of [-1, 1] as const) {
    const armOwner = side < 0 ? ARM_L : ARM_R;
    const forearmOwner = side < 0 ? FOREARM_L : FOREARM_R;
    const x = side * 0.268 * s * w;
    body.box(x, 1.3 * s, 0, 0.13 * s * w, 0.1 * s, 0.18 * s * w, OLIVE_DARK, armOwner);
    body.frustum(x, 1.11 * s, 1.36 * s, 0, 0.105 * s * w, 0.11 * s * w, 0.125 * s * w, 0.125 * s * w, OLIVE, armOwner);
    body.frustum(x, 0.87 * s, 1.12 * s, 0, 0.088 * s * w, 0.092 * s * w, 0.1 * s * w, 0.1 * s * w, OLIVE, forearmOwner);
    body.box(x, 0.78 * s, 0.01 * s * w, 0.085 * s * w, 0.095 * s, 0.105 * s * w, BOOT, forearmOwner);
  }
  body.box(-0.336 * s * w, 1.15 * s, 0.02 * s * w, 0.012 * s, 0.07 * s, 0.07 * s * w, PATCH, ARM_L);

  // Legs.
  for (const side of [-1, 1] as const) {
    const thighOwner = side < 0 ? THIGH_L : THIGH_R;
    const shinOwner = side < 0 ? SHIN_L : SHIN_R;
    const x = side * 0.105 * s * w;
    body.frustum(x, 0.5 * s, 0.93 * s, 0, 0.17 * s * w, 0.18 * s * w, 0.19 * s * w, 0.2 * s * w, PANTS, thighOwner);
    body.box(x, 0.44 * s, 0.06 * s * w, 0.13 * s * w, 0.11 * s, 0.11 * s * w, GEAR, shinOwner);
    body.frustum(x, 0.1 * s, 0.51 * s, 0, 0.12 * s * w, 0.13 * s * w, 0.145 * s * w, 0.15 * s * w, PANTS, shinOwner);
    body.box(x, 0.1 * s, 0.01 * s * w, 0.14 * s * w, 0.12 * s, 0.16 * s * w, BOOT, shinOwner);
    body.box(x, 0, 0.05 * s * w, 0.15 * s * w, 0.1 * s, 0.28 * s * w, BOOT, shinOwner);
  }
  body.box(0.2 * s * w, 0.58 * s, 0, 0.075 * s * w, 0.2 * s, 0.1 * s * w, GEAR, THIGH_R);

  // Slung rifle: diagonal across the pack.
  body.rotated(0, 1.2 * s, -0.31 * s * w, 24 * (Math.PI / 180), () => {
    body.box(0, 1.04 * s, -0.31 * s * w, 0.06 * s * w, 0.35 * s, 0.06 * s * w, METAL, SPINE);
    body.box(0, 1.39 * s, -0.31 * s * w, 0.028 * s * w, 0.34 * s, 0.028 * s * w, METAL, SPINE);
    body.box(0, 0.92 * s, -0.31 * s * w, 0.055 * s * w, 0.13 * s, 0.075 * s * w, WOOD, SPINE);
    body.box(0, 1.1 * s, -0.375 * s * w, 0.04 * s * w, 0.13 * s, 0.05 * s * w, GEAR, SPINE);
  });

  const mesh: PolyMesh = {
    positions: body.positions,
    indices: body.indices,
    colors: body.colors,
  };

  // Bones branch: hips -> spine -> head/arms, hips -> thighs -> shins.
  const bones: RigBone[] = [
    { id: HIPS, name: "Hips", offset: [0, 0.94 * s, 0], length: 0.12 * s, rotation: [0, 0, 0] },
    { id: SPINE, name: "Spine", parentId: HIPS, offset: [0, 0.1 * s, 0], length: 0.34 * s, rotation: [0, 0, 0] },
    { id: HEAD, name: "Head", parentId: SPINE, offset: [0, 0.38 * s, 0], length: 0.24 * s, rotation: [0, 0, 0] },
    { id: ARM_L, name: "Arm.L", parentId: SPINE, offset: [-0.268 * s * w, 0.32 * s, 0], length: 0.24 * s, rotation: [0, 0, 0] },
    { id: FOREARM_L, name: "Forearm.L", parentId: ARM_L, offset: [0, -0.24 * s, 0], length: 0.25 * s, rotation: [0, 0, 0] },
    { id: ARM_R, name: "Arm.R", parentId: SPINE, offset: [0.268 * s * w, 0.32 * s, 0], length: 0.24 * s, rotation: [0, 0, 0] },
    { id: FOREARM_R, name: "Forearm.R", parentId: ARM_R, offset: [0, -0.24 * s, 0], length: 0.25 * s, rotation: [0, 0, 0] },
    { id: THIGH_L, name: "Thigh.L", parentId: HIPS, offset: [-0.105 * s * w, -0.02 * s, 0], length: 0.42 * s, rotation: [0, 0, 0] },
    { id: SHIN_L, name: "Shin.L", parentId: THIGH_L, offset: [0, -0.42 * s, 0], length: 0.41 * s, rotation: [0, 0, 0] },
    { id: THIGH_R, name: "Thigh.R", parentId: HIPS, offset: [0.105 * s * w, -0.02 * s, 0], length: 0.42 * s, rotation: [0, 0, 0] },
    { id: SHIN_R, name: "Shin.R", parentId: THIGH_R, offset: [0, -0.42 * s, 0], length: 0.41 * s, rotation: [0, 0, 0] },
  ];

  // facetMesh emits three vertices per triangle in index order, so the rigid
  // part assignment maps one-to-one onto the final skinned vertex ids.
  const weightOverrides: RigWeightOverride[] = [];
  for (let t = 0; t < body.indices.length / 3; t += 1) {
    for (let k = 0; k < 3; k += 1) {
      const owner = body.owners[body.indices[t * 3 + k]];
      if (!owner) continue;
      weightOverrides.push({ vertex: t * 3 + k, boneIds: [owner], weights: [1] });
    }
  }

  return { mesh, bones, weightOverrides };
}
