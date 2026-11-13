import { MAX_POLY_TRIANGLES, MAX_POLY_VERTICES, type PolyMesh } from "./lowpoly";
import { rotateEuler } from "./pivot";
import type { SceneNode, Vec3 } from "./types";

/**
 * BSP-tree CSG (the classic csg.js algorithm) over triangle soups.
 *
 * Both inputs are baked into world space first, and the result is returned in
 * world space too, so the caller adds a node at the origin. The BSP splits
 * polygons against each other's planes; coplanar faces are kept on the side
 * their normal faces, which is what makes unioning touching boxes work.
 */

export const BOOLEAN_OPS = ["union", "subtract", "intersect"] as const;
export type BooleanOp = (typeof BOOLEAN_OPS)[number];

export function isBooleanOp(value: unknown): value is BooleanOp {
  return value === "union" || value === "subtract" || value === "intersect";
}

const EPSILON = 1e-5;
const COPLANAR = 0;
const FRONT = 1;
const BACK = 2;
const SPANNING = 3;
const MAX_DEPTH = 256;
const CREATED_LIMIT = MAX_POLY_TRIANGLES * 4;

interface Budget {
  created: number;
}

function sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function lerp(a: Vec3, b: Vec3, t: number): Vec3 {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function normalize(v: Vec3): Vec3 {
  const length = Math.hypot(v[0], v[1], v[2]);
  return length < 1e-12 ? [0, 0, 0] : [v[0] / length, v[1] / length, v[2] / length];
}

class Plane {
  normal: Vec3;
  w: number;

  constructor(normal: Vec3, w: number) {
    this.normal = normal;
    this.w = w;
  }

  static fromPoints(a: Vec3, b: Vec3, c: Vec3): Plane | null {
    const normal = normalize(cross(sub(b, a), sub(c, a)));
    if (normal[0] === 0 && normal[1] === 0 && normal[2] === 0) return null;
    return new Plane(normal, dot(normal, a));
  }

  clone(): Plane {
    return new Plane([...this.normal], this.w);
  }

  flip(): void {
    this.normal = [-this.normal[0], -this.normal[1], -this.normal[2]];
    this.w = -this.w;
  }
}

class Polygon {
  vertices: Vec3[];
  plane: Plane;

  constructor(vertices: Vec3[], plane: Plane) {
    this.vertices = vertices;
    this.plane = plane;
  }

  static fromVertices(vertices: Vec3[]): Polygon | null {
    const plane = Plane.fromPoints(vertices[0], vertices[1], vertices[2]);
    return plane ? new Polygon(vertices, plane) : null;
  }

  flip(): void {
    this.vertices.reverse();
    this.plane.flip();
  }
}

function splitPolygon(
  plane: Plane,
  polygon: Polygon,
  coplanarFront: Polygon[],
  coplanarBack: Polygon[],
  front: Polygon[],
  back: Polygon[],
  budget: Budget,
): void {
  let polygonType = 0;
  const types: number[] = [];
  for (const vertex of polygon.vertices) {
    const distance = dot(plane.normal, vertex) - plane.w;
    const type = distance < -EPSILON ? BACK : distance > EPSILON ? FRONT : COPLANAR;
    polygonType |= type;
    types.push(type);
  }
  if (polygonType === COPLANAR) {
    (dot(plane.normal, polygon.plane.normal) > 0 ? coplanarFront : coplanarBack).push(polygon);
    return;
  }
  if (polygonType === FRONT) {
    front.push(polygon);
    return;
  }
  if (polygonType === BACK) {
    back.push(polygon);
    return;
  }
  const frontVertices: Vec3[] = [];
  const backVertices: Vec3[] = [];
  const count = polygon.vertices.length;
  for (let i = 0; i < count; i += 1) {
    const j = (i + 1) % count;
    const ti = types[i];
    const tj = types[j];
    const vi = polygon.vertices[i];
    const vj = polygon.vertices[j];
    if (ti !== BACK) frontVertices.push(vi);
    if (ti !== FRONT) backVertices.push(ti !== BACK ? [...vi] as Vec3 : vi);
    if ((ti | tj) === SPANNING) {
      const denominator = dot(plane.normal, sub(vj, vi));
      const t = denominator === 0 ? 0 : (plane.w - dot(plane.normal, vi)) / denominator;
      const vertex = lerp(vi, vj, t);
      frontVertices.push(vertex);
      backVertices.push([...vertex] as Vec3);
    }
  }
  if (frontVertices.length >= 3) {
    const piece = Polygon.fromVertices(frontVertices);
    if (piece) {
      front.push(piece);
      budget.created += 1;
    }
  }
  if (backVertices.length >= 3) {
    const piece = Polygon.fromVertices(backVertices);
    if (piece) {
      back.push(piece);
      budget.created += 1;
    }
  }
  if (budget.created > CREATED_LIMIT) throw new Error("meshwick_boolean result grew past its polygon budget");
}

class Node {
  plane: Plane | null = null;
  front: Node | null = null;
  back: Node | null = null;
  polygons: Polygon[] = [];

  constructor(polygons: Polygon[], budget: Budget, depth = 0) {
    this.build(polygons, budget, depth);
  }

  invert(): void {
    for (const polygon of this.polygons) polygon.flip();
    this.plane?.flip();
    this.front?.invert();
    this.back?.invert();
    const front = this.front;
    this.front = this.back;
    this.back = front;
  }

  clipPolygons(polygons: Polygon[], budget: Budget): Polygon[] {
    if (!this.plane) return polygons.slice();
    let front: Polygon[] = [];
    let back: Polygon[] = [];
    for (const polygon of polygons) {
      splitPolygon(this.plane, polygon, front, back, front, back, budget);
    }
    if (this.front) front = this.front.clipPolygons(front, budget);
    back = this.back ? this.back.clipPolygons(back, budget) : [];
    return front.concat(back);
  }

  clipTo(other: Node, budget: Budget): void {
    this.polygons = other.clipPolygons(this.polygons, budget);
    this.front?.clipTo(other, budget);
    this.back?.clipTo(other, budget);
  }

  allPolygons(): Polygon[] {
    let polygons = this.polygons.slice();
    if (this.front) polygons = polygons.concat(this.front.allPolygons());
    if (this.back) polygons = polygons.concat(this.back.allPolygons());
    return polygons;
  }

  build(polygons: Polygon[], budget: Budget, depth = 0): void {
    if (!polygons.length) return;
    if (depth > MAX_DEPTH) throw new Error("meshwick_boolean split too deep; decimate the inputs");
    if (!this.plane) this.plane = polygons[0].plane.clone();
    const front: Polygon[] = [];
    const back: Polygon[] = [];
    for (const polygon of polygons) {
      splitPolygon(this.plane, polygon, this.polygons, this.polygons, front, back, budget);
    }
    if (front.length) {
      if (!this.front) this.front = new Node([], budget, depth + 1);
      this.front.build(front, budget, depth + 1);
    }
    if (back.length) {
      if (!this.back) this.back = new Node([], budget, depth + 1);
      this.back.build(back, budget, depth + 1);
    }
  }
}

function toPolygons(mesh: PolyMesh): Polygon[] {
  const polygons: Polygon[] = [];
  for (let i = 0; i + 2 < mesh.indices.length; i += 3) {
    const a = mesh.indices[i] * 3;
    const b = mesh.indices[i + 1] * 3;
    const c = mesh.indices[i + 2] * 3;
    const vertices: Vec3[] = [
      [mesh.positions[a], mesh.positions[a + 1], mesh.positions[a + 2]],
      [mesh.positions[b], mesh.positions[b + 1], mesh.positions[b + 2]],
      [mesh.positions[c], mesh.positions[c + 1], mesh.positions[c + 2]],
    ];
    const polygon = Polygon.fromVertices(vertices);
    if (polygon) polygons.push(polygon);
  }
  return polygons;
}

export function worldMesh(node: SceneNode): PolyMesh | null {
  if (!node.mesh) return null;
  const pivot = node.pivot;
  const positions: number[] = [];
  for (let i = 0; i < node.mesh.positions.length; i += 3) {
    const local: Vec3 = [
      (node.mesh.positions[i] - pivot[0]) * node.scale[0],
      (node.mesh.positions[i + 1] - pivot[1]) * node.scale[1],
      (node.mesh.positions[i + 2] - pivot[2]) * node.scale[2],
    ];
    const rotated = rotateEuler(local, node.rotation);
    positions.push(
      rotated[0] + pivot[0] + node.position[0],
      rotated[1] + pivot[1] + node.position[1],
      rotated[2] + pivot[2] + node.position[2],
    );
  }
  return { positions, indices: [...node.mesh.indices] };
}

function combine(a: PolyMesh, b: PolyMesh, op: BooleanOp, budget: Budget): Polygon[] {
  const left = new Node(toPolygons(a), budget);
  const right = new Node(toPolygons(b), budget);
  if (op === "union") {
    left.clipTo(right, budget);
    right.clipTo(left, budget);
    right.invert();
    right.clipTo(left, budget);
    right.invert();
    left.build(right.allPolygons(), budget);
    return left.allPolygons();
  }
  if (op === "subtract") {
    left.invert();
    left.clipTo(right, budget);
    right.clipTo(left, budget);
    right.invert();
    right.clipTo(left, budget);
    right.invert();
    left.build(right.allPolygons(), budget);
    left.invert();
    return left.allPolygons();
  }
  left.invert();
  right.clipTo(left, budget);
  right.invert();
  left.clipTo(right, budget);
  right.clipTo(left, budget);
  left.build(right.allPolygons(), budget);
  left.invert();
  return left.allPolygons();
}

export interface BooleanResult {
  mesh?: PolyMesh;
  error?: string;
}

export function booleanMeshes(a: PolyMesh, b: PolyMesh, op: BooleanOp): BooleanResult {
  if (!a.indices.length || !b.indices.length) return { error: "meshwick_boolean needs two meshes with faces" };
  const budget: Budget = { created: 0 };
  let polygons: Polygon[];
  try {
    polygons = combine(a, b, op, budget);
  } catch (error) {
    return { error: error instanceof Error ? error.message : "meshwick_boolean failed" };
  }
  const positions: number[] = [];
  const indices: number[] = [];
  const lookup = new Map<string, number>();
  const key = (vertex: Vec3) =>
    `${Math.round(vertex[0] * 10000)},${Math.round(vertex[1] * 10000)},${Math.round(vertex[2] * 10000)}`;
  for (const polygon of polygons) {
    const ids = polygon.vertices.map((vertex) => {
      const lookupKey = key(vertex);
      const existing = lookup.get(lookupKey);
      if (existing !== undefined) return existing;
      const index = positions.length / 3;
      positions.push(vertex[0], vertex[1], vertex[2]);
      lookup.set(lookupKey, index);
      return index;
    });
    for (let i = 1; i + 1 < ids.length; i += 1) indices.push(ids[0], ids[i], ids[i + 1]);
  }
  if (!indices.length) return { error: "meshwick_boolean produced no geometry; the meshes may not overlap" };
  if (positions.length / 3 > MAX_POLY_VERTICES || indices.length / 3 > MAX_POLY_TRIANGLES) {
    return {
      error: `meshwick_boolean produced ${indices.length / 3} triangles, over the lowpoly budget; decimate the inputs first`,
    };
  }
  return { mesh: { positions, indices } };
}
