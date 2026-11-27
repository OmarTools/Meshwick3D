/**
 * Declarative signed-distance modeling.
 *
 * A JSON tree of primitives, smooth booleans, and modifiers is evaluated as a
 * distance field and meshed with Surface Nets or optional dual contouring. The
 * result is an ordinary lowpoly mesh, so the rest of the studio (paint, rig,
 * UVs, export) can use it.
 *
 * Trees are deliberately bounded: 48 nodes, depth 6, and a triangle cap that
 * keeps the result inside the scene's mesh budget.
 */

import { MAX_POLY_TRIANGLES, MAX_POLY_VERTICES, type PolyMesh } from "./lowpoly";
import { rotateEuler } from "./pivot";
import type { Vec3 } from "./types";

export const SDF_PRIMITIVES = ["sphere", "box", "capsule", "cylinder", "torus"] as const;
export const SDF_BOOLEANS = ["union", "subtract", "intersect", "smooth_union", "smooth_subtract", "smooth_intersect"] as const;
export const SDF_MODIFIERS = ["round", "shell", "twist", "bend", "taper", "displace", "mirror", "repeat"] as const;

export const SDF_MAX_NODES = 48;
export const SDF_MAX_DEPTH = 6;
export const SDF_MAX_RESOLUTION = 40;
export const SDF_DEFAULT_RESOLUTION = 22;
export const SDF_MESHERS = ["surface_nets", "dual_contouring"] as const;
export type SdfMesher = (typeof SDF_MESHERS)[number];

export type SdfOp = (typeof SDF_PRIMITIVES)[number] | (typeof SDF_BOOLEANS)[number] | (typeof SDF_MODIFIERS)[number];

type Transform = {
  position: Vec3;
  rotation: Vec3;
  scale: Vec3;
};

export type SdfNode = Transform & {
  op: SdfOp;
  radius?: number;
  size?: Vec3;
  height?: number;
  tube?: number;
  smoothness?: number;
  thickness?: number;
  angle?: number;
  amount?: number;
  frequency?: number;
  axis?: "x" | "y" | "z";
  spacing?: Vec3;
  count?: number;
  children: SdfNode[];
};

type Box = { min: Vec3; max: Vec3 };
type BuildOptions = { resolution?: number; seat?: boolean; mesher?: SdfMesher };

const OPS = new Set<string>([...SDF_PRIMITIVES, ...SDF_BOOLEANS, ...SDF_MODIFIERS]);

function num(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function point(value: unknown, fallback: Vec3, min = -20, max = 20): Vec3 {
  if (!Array.isArray(value) || value.length < 3) return [...fallback];
  const out = value.slice(0, 3).map((entry) => Number(entry));
  if (out.some((entry) => !Number.isFinite(entry))) return [...fallback];
  return out.map((entry) => Math.min(max, Math.max(min, entry))) as Vec3;
}

function scaleOf(value: unknown): Vec3 {
  if (typeof value === "number" && Number.isFinite(value)) {
    const n = Math.min(8, Math.max(0.05, value));
    return [n, n, n];
  }
  if (Array.isArray(value) && value.length >= 3) {
    const out = value.slice(0, 3).map((entry) => Number(entry));
    if (out.every(Number.isFinite)) {
      return out.map((entry) => Math.min(8, Math.max(0.05, entry))) as Vec3;
    }
  }
  return [1, 1, 1];
}

function sanitize(raw: unknown, depth: number, budget: { left: number }): SdfNode | string {
  if (!raw || typeof raw !== "object") return "SDF nodes must be objects";
  if (depth > SDF_MAX_DEPTH) return `SDF tree is deeper than ${SDF_MAX_DEPTH}`;
  if (budget.left <= 0) return `SDF tree has more than ${SDF_MAX_NODES} nodes`;
  const source = raw as Record<string, unknown>;
  const op = typeof source.op === "string" ? source.op : "";
  if (!OPS.has(op)) return `unknown SDF op "${op}"`;
  budget.left -= 1;

  const children: SdfNode[] = [];
  const rawChildren = Array.isArray(source.children) ? source.children : [];
  const boolean = (SDF_BOOLEANS as readonly string[]).includes(op);
  const modifier = (SDF_MODIFIERS as readonly string[]).includes(op);
  if (boolean) {
    if (rawChildren.length < 2) return `${op} needs at least two children`;
    if (rawChildren.length > 8) return `${op} supports at most eight children`;
  } else if (modifier) {
    if (rawChildren.length !== 1) return `${op} needs exactly one child`;
  } else if (rawChildren.length) {
    return `${op} is a primitive and cannot have children`;
  }
  for (const child of rawChildren) {
    const parsed = sanitize(child, depth + 1, budget);
    if (typeof parsed === "string") return parsed;
    children.push(parsed);
  }

  const node: SdfNode = {
    op: op as SdfOp,
    position: point(source.position, [0, 0, 0]),
    rotation: point(source.rotation, [0, 0, 0], -360, 360),
    scale: scaleOf(source.scale),
    children,
  };
  if (op === "sphere") node.radius = num(source.radius, 0.05, 8, 0.5);
  if (op === "box") node.size = point(source.size, [1, 1, 1], 0.05, 8);
  if (op === "capsule" || op === "cylinder") {
    node.radius = num(source.radius, 0.05, 4, 0.35);
    node.height = num(source.height, 0.05, 8, 1);
  }
  if (op === "torus") {
    node.radius = num(source.radius, 0.1, 6, 0.5);
    node.tube = num(source.tube, 0.02, 3, 0.15);
  }
  if (op.startsWith("smooth_")) node.smoothness = num(source.smoothness, 0.001, 2, 0.2);
  if (op === "round") node.radius = num(source.radius, 0.005, 2, 0.1);
  if (op === "shell") node.thickness = num(source.thickness, 0.005, 2, 0.05);
  if (op === "twist" || op === "bend") node.angle = num(source.angle, -720, 720, 45);
  if (op === "taper") node.amount = num(source.amount, -0.9, 3, 0.2);
  if (op === "displace") {
    node.amount = num(source.amount, 0, 1, 0.05);
    node.frequency = num(source.frequency, 0.1, 20, 4);
  }
  if (op === "mirror") node.axis = source.axis === "y" || source.axis === "z" ? source.axis : "x";
  if (op === "repeat") {
    node.spacing = point(source.spacing, [1, 1, 1], 0.05, 8);
    node.count = Math.round(num(source.count, 1, 8, 2));
  }
  return node;
}

export function sanitizeSdf(value: unknown): { tree: SdfNode; count: number } | { error: string } {
  const budget = { left: SDF_MAX_NODES };
  const parsed = sanitize(value, 0, budget);
  if (typeof parsed === "string") return { error: parsed };
  return { tree: parsed, count: SDF_MAX_NODES - budget.left };
}

function applyTransform(p: Vec3, t: Transform): Vec3 {
  const scaled: Vec3 = [p[0] * t.scale[0], p[1] * t.scale[1], p[2] * t.scale[2]];
  const rotated = rotateEuler(scaled, t.rotation);
  return [rotated[0] + t.position[0], rotated[1] + t.position[1], rotated[2] + t.position[2]];
}

function inverseTransform(p: Vec3, t: Transform): Vec3 {
  const local: Vec3 = [p[0] - t.position[0], p[1] - t.position[1], p[2] - t.position[2]];
  const rotated = rotateEuler(local, [-t.rotation[0], -t.rotation[1], -t.rotation[2]]);
  return [rotated[0] / t.scale[0], rotated[1] / t.scale[1], rotated[2] / t.scale[2]];
}

function length3(x: number, y: number, z: number): number {
  return Math.sqrt(x * x + y * y + z * z);
}

function smin(a: number, b: number, k: number): number {
  const h = Math.max(0, Math.min(1, 0.5 + (0.5 * (b - a)) / k));
  return b + (a - b) * h - k * h * (1 - h);
}

function smax(a: number, b: number, k: number): number {
  return -smin(-a, -b, k);
}

function primitive(node: SdfNode, p: Vec3): number {
  switch (node.op) {
    case "sphere":
      return length3(p[0], p[1], p[2]) - (node.radius ?? 0.5);
    case "box": {
      const size = node.size ?? [1, 1, 1];
      const q: Vec3 = [
        Math.abs(p[0]) - size[0] / 2,
        Math.abs(p[1]) - size[1] / 2,
        Math.abs(p[2]) - size[2] / 2,
      ];
      const outside = length3(Math.max(q[0], 0), Math.max(q[1], 0), Math.max(q[2], 0));
      return outside + Math.min(Math.max(q[0], q[1], q[2]), 0);
    }
    case "capsule": {
      const radius = node.radius ?? 0.35;
      const half = (node.height ?? 1) / 2;
      const y = p[1] - Math.max(-half, Math.min(half, p[1]));
      return length3(p[0], y, p[2]) - radius;
    }
    case "cylinder": {
      const radius = node.radius ?? 0.35;
      const half = (node.height ?? 1) / 2;
      const dx = length3(p[0], 0, p[2]) - radius;
      const dy = Math.abs(p[1]) - half;
      return Math.min(Math.max(dx, dy), 0) + length3(Math.max(dx, 0), Math.max(dy, 0), 0);
    }
    case "torus": {
      const ring = node.radius ?? 0.5;
      const tube = node.tube ?? 0.15;
      const q = Math.sqrt(p[0] * p[0] + p[2] * p[2]) - ring;
      return Math.sqrt(q * q + p[1] * p[1]) - tube;
    }
    default:
      return 1;
  }
}

function evaluate(node: SdfNode, world: Vec3): number {
  const p = inverseTransform(world, node);
  if ((SDF_PRIMITIVES as readonly string[]).includes(node.op)) return primitive(node, p);
  if ((SDF_BOOLEANS as readonly string[]).includes(node.op)) {
    const values = node.children.map((child) => evaluate(child, p));
    const k = node.smoothness ?? 0.2;
    if (node.op === "union" || node.op === "smooth_union") {
      let d = values[0] ?? 1;
      for (let i = 1; i < values.length; i += 1) {
        d = node.op === "smooth_union" ? smin(d, values[i], k) : Math.min(d, values[i]);
      }
      return d;
    }
    if (node.op === "intersect" || node.op === "smooth_intersect") {
      let d = values[0] ?? 1;
      for (let i = 1; i < values.length; i += 1) {
        d = node.op === "smooth_intersect" ? smax(d, values[i], k) : Math.max(d, values[i]);
      }
      return d;
    }
    let d = values[0] ?? 1;
    for (let i = 1; i < values.length; i += 1) {
      const cut = node.op === "smooth_subtract" ? smax(d, -values[i], k) : Math.max(d, -values[i]);
      d = cut;
    }
    return d;
  }

  const child = node.children[0];
  if (!child) return 1;
  switch (node.op) {
    case "round":
      return evaluate(child, p) - (node.radius ?? 0.1);
    case "shell":
      return Math.abs(evaluate(child, p)) - (node.thickness ?? 0.05);
    case "twist": {
      const angle = ((node.angle ?? 45) * p[1] * Math.PI) / 180;
      const c = Math.cos(angle);
      const s = Math.sin(angle);
      return evaluate(child, [c * p[0] - s * p[2], p[1], s * p[0] + c * p[2]]);
    }
    case "bend": {
      const angle = ((node.angle ?? 45) * p[1] * Math.PI) / 180;
      const c = Math.cos(angle);
      const s = Math.sin(angle);
      return evaluate(child, [c * p[0] - s * p[1], s * p[0] + c * p[1], p[2]]);
    }
    case "taper": {
      const factor = Math.max(0.05, 1 + (node.amount ?? 0.2) * p[1]);
      return evaluate(child, [p[0] / factor, p[1], p[2] / factor]);
    }
    case "displace": {
      const amount = node.amount ?? 0.05;
      const frequency = node.frequency ?? 4;
      return (
        evaluate(child, p) +
        amount * Math.sin(frequency * p[0]) * Math.sin(frequency * p[1]) * Math.sin(frequency * p[2])
      );
    }
    case "mirror": {
      const axis = node.axis === "y" ? 1 : node.axis === "z" ? 2 : 0;
      const q: Vec3 = [p[0], p[1], p[2]];
      q[axis] = Math.abs(q[axis]);
      return evaluate(child, q);
    }
    case "repeat": {
      const spacing = node.spacing ?? [1, 1, 1];
      const count = node.count ?? 2;
      const low = -Math.floor(count / 2);
      const high = Math.ceil(count / 2) - 1;
      const q: Vec3 = [0, 0, 0];
      for (let axis = 0; axis < 3; axis += 1) {
        const cell = Math.max(0.05, spacing[axis]);
        const index = Math.round(p[axis] / cell);
        if (index < low || index > high) return cell;
        q[axis] = p[axis] - cell * index;
      }
      return evaluate(child, q);
    }
    default:
      return 1;
  }
}

function emptyBox(): Box {
  return { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
}

function unionBox(a: Box, b: Box): Box {
  return {
    min: [Math.min(a.min[0], b.min[0]), Math.min(a.min[1], b.min[1]), Math.min(a.min[2], b.min[2])],
    max: [Math.max(a.max[0], b.max[0]), Math.max(a.max[1], b.max[1]), Math.max(a.max[2], b.max[2])],
  };
}

function transformBox(box: Box, t: Transform): Box {
  const out = emptyBox();
  for (const x of [box.min[0], box.max[0]]) {
    for (const y of [box.min[1], box.max[1]]) {
      for (const z of [box.min[2], box.max[2]]) {
        const p = applyTransform([x, y, z], t);
        for (let axis = 0; axis < 3; axis += 1) {
          out.min[axis] = Math.min(out.min[axis], p[axis]);
          out.max[axis] = Math.max(out.max[axis], p[axis]);
        }
      }
    }
  }
  return out;
}

function padBox(box: Box, pad: number): Box {
  return {
    min: [box.min[0] - pad, box.min[1] - pad, box.min[2] - pad],
    max: [box.max[0] + pad, box.max[1] + pad, box.max[2] + pad],
  };
}

function localBox(node: SdfNode): Box {
  switch (node.op) {
    case "sphere": {
      const r = node.radius ?? 0.5;
      return { min: [-r, -r, -r], max: [r, r, r] };
    }
    case "box": {
      const s = node.size ?? [1, 1, 1];
      return { min: [-s[0] / 2, -s[1] / 2, -s[2] / 2], max: [s[0] / 2, s[1] / 2, s[2] / 2] };
    }
    case "capsule": {
      const r = node.radius ?? 0.35;
      const h = (node.height ?? 1) / 2;
      return { min: [-r, -h - r, -r], max: [r, h + r, r] };
    }
    case "cylinder": {
      const r = node.radius ?? 0.35;
      const h = (node.height ?? 1) / 2;
      return { min: [-r, -h, -r], max: [r, h, r] };
    }
    case "torus": {
      const r = (node.radius ?? 0.5) + (node.tube ?? 0.15);
      const tube = node.tube ?? 0.15;
      return { min: [-r, -tube, -r], max: [r, tube, r] };
    }
    default:
      return { min: [0, 0, 0], max: [0, 0, 0] };
  }
}

function boundsOf(node: SdfNode): Box {
  let box: Box;
  if ((SDF_PRIMITIVES as readonly string[]).includes(node.op)) {
    box = localBox(node);
  } else if ((SDF_BOOLEANS as readonly string[]).includes(node.op)) {
    box = emptyBox();
    const childBoxes = node.children.map(boundsOf);
    if (node.op === "union" || node.op === "smooth_union") {
      for (const child of childBoxes) box = unionBox(box, child);
      if (node.op === "smooth_union") box = padBox(box, node.smoothness ?? 0.2);
    } else if (node.op === "subtract" || node.op === "smooth_subtract") {
      box = childBoxes[0] ?? box;
    } else {
      box = childBoxes[0] ?? box;
      if (node.op === "smooth_intersect") box = padBox(box, node.smoothness ?? 0.2);
      for (let i = 1; i < childBoxes.length; i += 1) {
        const other = childBoxes[i];
        box = {
          min: [Math.max(box.min[0], other.min[0]), Math.max(box.min[1], other.min[1]), Math.max(box.min[2], other.min[2])],
          max: [Math.min(box.max[0], other.max[0]), Math.min(box.max[1], other.max[1]), Math.min(box.max[2], other.max[2])],
        };
      }
      if (box.min[0] > box.max[0] || box.min[1] > box.max[1] || box.min[2] > box.max[2]) {
        box = childBoxes[0] ?? box;
      }
    }
  } else {
    const child = node.children[0];
    box = child ? boundsOf(child) : emptyBox();
    const span = Math.max(box.max[0] - box.min[0], box.max[1] - box.min[1], box.max[2] - box.min[2]);
    if (node.op === "round") box = padBox(box, node.radius ?? 0.1);
    if (node.op === "shell") box = padBox(box, (node.thickness ?? 0.05) + 0.02);
    if (node.op === "twist" || node.op === "bend") box = padBox(box, 0.1 + Math.abs(node.angle ?? 45) / 180 * span * 0.5);
    if (node.op === "taper") box = padBox(box, 0.1 + Math.abs(node.amount ?? 0.2) * span * 0.5);
    if (node.op === "displace") box = padBox(box, (node.amount ?? 0.05) + 0.02);
    if (node.op === "mirror") {
      const axis = node.axis === "y" ? 1 : node.axis === "z" ? 2 : 0;
      const extent = Math.max(Math.abs(box.min[axis]), Math.abs(box.max[axis]));
      box.min[axis] = -extent;
      box.max[axis] = extent;
    }
    if (node.op === "repeat") {
      const spacing = node.spacing ?? [1, 1, 1];
      const count = node.count ?? 2;
      for (let axis = 0; axis < 3; axis += 1) {
        const reach = Math.max(0.05, spacing[axis]) * Math.max(0, (count - 1) / 2);
        box.min[axis] -= reach;
        box.max[axis] += reach;
      }
    }
  }
  return transformBox(box, node);
}

const CORNERS: Vec3[] = [
  [0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0],
  [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1],
];
const EDGES: Array<[number, number]> = [
  [0, 1], [2, 3], [4, 5], [6, 7],
  [0, 2], [1, 3], [4, 6], [5, 7],
  [0, 4], [1, 5], [2, 6], [3, 7],
];

export function buildSdfMesh(treeValue: unknown, options: BuildOptions = {}) {
  const parsed = sanitizeSdf(treeValue);
  if ("error" in parsed) return { error: parsed.error };
  const resolution = Math.round(num(options.resolution, 8, SDF_MAX_RESOLUTION, SDF_DEFAULT_RESOLUTION));
  const box = boundsOf(parsed.tree);
  if (![box.min[0], box.min[1], box.min[2], box.max[0], box.max[1], box.max[2]].every(Number.isFinite)) {
    return { error: "SDF bounds are not finite" };
  }
  if (box.max[0] - box.min[0] > 40 || box.max[1] - box.min[1] > 40 || box.max[2] - box.min[2] > 40) {
    return { error: "SDF bounds exceed 40 meters; move parts closer together" };
  }
  const span = Math.max(box.max[0] - box.min[0], box.max[1] - box.min[1], box.max[2] - box.min[2], 0.2);
  const step = span / resolution;
  const padded: Box = padBox(box, step * 1.5);
  const nx = Math.max(3, Math.ceil((padded.max[0] - padded.min[0]) / step) + 1);
  const ny = Math.max(3, Math.ceil((padded.max[1] - padded.min[1]) / step) + 1);
  const nz = Math.max(3, Math.ceil((padded.max[2] - padded.min[2]) / step) + 1);
  if (nx * ny * nz > 260_000) {
    return { error: "SDF grid is too large; lower resolution or reduce the bounds" };
  }

  const values = new Float32Array(nx * ny * nz);
  let negative = 0;
  let positive = 0;
  for (let z = 0; z < nz; z += 1) {
    for (let y = 0; y < ny; y += 1) {
      for (let x = 0; x < nx; x += 1) {
        const point: Vec3 = [
          padded.min[0] + x * step,
          padded.min[1] + y * step,
          padded.min[2] + z * step,
        ];
        const distance = evaluate(parsed.tree, point);
        values[(z * ny + y) * nx + x] = distance;
        if (distance < 0) negative += 1;
        else positive += 1;
      }
    }
  }
  if (!negative) return { error: "SDF has no inside; check primitive sizes and boolean children" };
  if (!positive) return { error: "SDF is inside at every sample; reduce sizes or raise resolution" };

  const eps = step * 0.3;
  const gradient = (p: Vec3): Vec3 => [
    evaluate(parsed.tree, [p[0] + eps, p[1], p[2]]) - evaluate(parsed.tree, [p[0] - eps, p[1], p[2]]),
    evaluate(parsed.tree, [p[0], p[1] + eps, p[2]]) - evaluate(parsed.tree, [p[0], p[1] - eps, p[2]]),
    evaluate(parsed.tree, [p[0], p[1], p[2] + eps]) - evaluate(parsed.tree, [p[0], p[1], p[2] - eps]),
  ];
  const mesher: SdfMesher = options.mesher === "dual_contouring" ? "dual_contouring" : "surface_nets";

  /**
   * Dual contouring places one vertex per surface cell by minimising the
   * quadratic error of the edge crossings' tangent planes. Regularising toward
   * the crossing centroid keeps flat and single-plane cells stable, while
   * two- and three-plane cells resolve creases and corners.
   */
  const qefVertex = (x: number, y: number, z: number, cornerValues: number[]): Vec3 | null => {
    const points: Vec3[] = [];
    const normals: Vec3[] = [];
    for (const [a, b] of EDGES) {
      const va = cornerValues[a];
      const vb = cornerValues[b];
      if ((va < 0) === (vb < 0)) continue;
      const t = va / (va - vb);
      const ca = CORNERS[a];
      const cb = CORNERS[b];
      const px = padded.min[0] + (x + ca[0] + (cb[0] - ca[0]) * t) * step;
      const py = padded.min[1] + (y + ca[1] + (cb[1] - ca[1]) * t) * step;
      const pz = padded.min[2] + (z + ca[2] + (cb[2] - ca[2]) * t) * step;
      const n = gradient([px, py, pz]);
      const length = Math.hypot(n[0], n[1], n[2]);
      if (length < 1e-9) continue;
      points.push([px, py, pz]);
      normals.push([n[0] / length, n[1] / length, n[2] / length]);
    }
    if (!points.length) return null;
    const centre: Vec3 = [0, 0, 0];
    for (const point of points) {
      centre[0] += point[0] / points.length;
      centre[1] += point[1] / points.length;
      centre[2] += point[2] / points.length;
    }
    let a00 = 0, a01 = 0, a02 = 0, a11 = 0, a12 = 0, a22 = 0;
    let b0 = 0, b1 = 0, b2 = 0;
    for (let index = 0; index < points.length; index += 1) {
      const dx = points[index][0] - centre[0];
      const dy = points[index][1] - centre[1];
      const dz = points[index][2] - centre[2];
      const [nx, ny, nz] = normals[index];
      const d = nx * dx + ny * dy + nz * dz;
      a00 += nx * nx;
      a01 += nx * ny;
      a02 += nx * nz;
      a11 += ny * ny;
      a12 += ny * nz;
      a22 += nz * nz;
      b0 += nx * d;
      b1 += ny * d;
      b2 += nz * d;
    }
    // Pull singular systems back toward the centroid.
    const lambda = 0.02;
    a00 += lambda;
    a11 += lambda;
    a22 += lambda;
    const det = a00 * (a11 * a22 - a12 * a12) - a01 * (a01 * a22 - a12 * a02) + a02 * (a01 * a12 - a11 * a02);
    if (Math.abs(det) < 1e-12) return centre;
    const dx = (b0 * (a11 * a22 - a12 * a12) - a01 * (b1 * a22 - a12 * b2) + a02 * (b1 * a12 - a11 * b2)) / det;
    const dy = (a00 * (b1 * a22 - a12 * b2) - b0 * (a01 * a22 - a12 * a02) + a02 * (a01 * b2 - b1 * a02)) / det;
    const dz = (a00 * (a11 * b2 - b1 * a12) - a01 * (a01 * b2 - b1 * a02) + b0 * (a01 * a12 - a11 * a02)) / det;
    const originX = padded.min[0] + x * step;
    const originY = padded.min[1] + y * step;
    const originZ = padded.min[2] + z * step;
    const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
    return [
      clamp(centre[0] + dx, originX, originX + step),
      clamp(centre[1] + dy, originY, originY + step),
      clamp(centre[2] + dz, originZ, originZ + step),
    ];
  };

  const cx = nx - 1;
  const cy = ny - 1;
  const cz = nz - 1;
  const cellVertices = new Int32Array(cx * cy * cz).fill(-1);
  const positions: number[] = [];
  const cellIndex = (x: number, y: number, z: number) => (z * cy + y) * cx + x;

  for (let z = 0; z < cz; z += 1) {
    for (let y = 0; y < cy; y += 1) {
      for (let x = 0; x < cx; x += 1) {
        const cornerValues = CORNERS.map((corner) => values[((z + corner[2]) * ny + (y + corner[1])) * nx + (x + corner[0])]);
        const inside = cornerValues.filter((value) => value < 0).length;
        if (inside === 0 || inside === 8) continue;
        if (mesher === "dual_contouring") {
          const placed = qefVertex(x, y, z, cornerValues);
          if (placed) {
            const index = positions.length / 3;
            positions.push(placed[0], placed[1], placed[2]);
            cellVertices[cellIndex(x, y, z)] = index;
            continue;
          }
          // A flat field with no usable gradient still needs a vertex, or the
          // shared quad topology would punch a hole in the surface.
        }
        let sumX = 0;
        let sumY = 0;
        let sumZ = 0;
        let crossings = 0;
        for (const [a, b] of EDGES) {
          const va = cornerValues[a];
          const vb = cornerValues[b];
          if ((va < 0) === (vb < 0)) continue;
          const t = va / (va - vb);
          const ca = CORNERS[a];
          const cb = CORNERS[b];
          sumX += x + ca[0] + (cb[0] - ca[0]) * t;
          sumY += y + ca[1] + (cb[1] - ca[1]) * t;
          sumZ += z + ca[2] + (cb[2] - ca[2]) * t;
          crossings += 1;
        }
        if (!crossings) continue;
        const index = positions.length / 3;
        positions.push(
          padded.min[0] + (sumX / crossings) * step,
          padded.min[1] + (sumY / crossings) * step,
          padded.min[2] + (sumZ / crossings) * step,
        );
        cellVertices[cellIndex(x, y, z)] = index;
      }
    }
  }

  if (positions.length / 3 > MAX_POLY_VERTICES) {
    return { error: `SDF mesh has ${positions.length / 3} vertices, over the ${MAX_POLY_VERTICES} cap; lower resolution` };
  }

  const indices: number[] = [];
  const quad = (a: number, b: number, c: number, d: number) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    indices.push(a, b, c, a, c, d);
  };
  const sampleValue = (x: number, y: number, z: number) => values[(z * ny + y) * nx + x];
  for (let z = 1; z < cz; z += 1) {
    for (let y = 1; y < cy; y += 1) {
      for (let x = 0; x < cx; x += 1) {
        if ((sampleValue(x, y, z) < 0) === (sampleValue(x + 1, y, z) < 0)) continue;
        quad(
          cellVertices[cellIndex(x, y - 1, z - 1)],
          cellVertices[cellIndex(x, y, z - 1)],
          cellVertices[cellIndex(x, y, z)],
          cellVertices[cellIndex(x, y - 1, z)],
        );
      }
    }
  }
  for (let z = 1; z < cz; z += 1) {
    for (let y = 0; y < cy; y += 1) {
      for (let x = 1; x < cx; x += 1) {
        if ((sampleValue(x, y, z) < 0) === (sampleValue(x, y + 1, z) < 0)) continue;
        quad(
          cellVertices[cellIndex(x - 1, y, z - 1)],
          cellVertices[cellIndex(x - 1, y, z)],
          cellVertices[cellIndex(x, y, z)],
          cellVertices[cellIndex(x, y, z - 1)],
        );
      }
    }
  }
  for (let z = 0; z < cz; z += 1) {
    for (let y = 1; y < cy; y += 1) {
      for (let x = 1; x < cx; x += 1) {
        if ((sampleValue(x, y, z) < 0) === (sampleValue(x, y, z + 1) < 0)) continue;
        quad(
          cellVertices[cellIndex(x - 1, y - 1, z)],
          cellVertices[cellIndex(x, y - 1, z)],
          cellVertices[cellIndex(x, y, z)],
          cellVertices[cellIndex(x - 1, y, z)],
        );
      }
    }
  }

  if (indices.length / 3 > MAX_POLY_TRIANGLES) {
    return {
      error: `SDF mesh has ${indices.length / 3} triangles, over the ${MAX_POLY_TRIANGLES} cap; lower resolution`,
    };
  }
  if (!indices.length) return { error: "SDF produced no triangles" };

  // Quad winding is ambiguous; use the field gradient to face outward.
  for (let t = 0; t < indices.length; t += 3) {
    const ia = indices[t] * 3;
    const ib = indices[t + 1] * 3;
    const ic = indices[t + 2] * 3;
    const ax = positions[ia];
    const ay = positions[ia + 1];
    const az = positions[ia + 2];
    const abx = positions[ib] - ax;
    const aby = positions[ib + 1] - ay;
    const abz = positions[ib + 2] - az;
    const acx = positions[ic] - ax;
    const acy = positions[ic + 1] - ay;
    const acz = positions[ic + 2] - az;
    const nxv = aby * acz - abz * acy;
    const nyv = abz * acx - abx * acz;
    const nzv = abx * acy - aby * acx;
    const center: Vec3 = [
      (ax + positions[ib] + positions[ic]) / 3,
      (ay + positions[ib + 1] + positions[ic + 1]) / 3,
      (az + positions[ib + 2] + positions[ic + 2]) / 3,
    ];
    const g = gradient(center);
    if (nxv * g[0] + nyv * g[1] + nzv * g[2] < 0) {
      const swap = indices[t + 1];
      indices[t + 1] = indices[t + 2];
      indices[t + 2] = swap;
    }
  }

  let minY = Infinity;
  for (let i = 1; i < positions.length; i += 3) minY = Math.min(minY, positions[i]);
  const seat = options.seat !== false;
  const mesh: PolyMesh = {
    positions: positions.map((value, index) =>
      Math.round((seat && index % 3 === 1 ? value - minY : value) * 100000) / 100000,
    ),
    indices,
  };

  return {
    mesh,
    vertices: mesh.positions.length / 3,
    triangles: mesh.indices.length / 3,
    nodes: parsed.count,
    resolution,
    mesher,
  };
}
