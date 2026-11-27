/**
 * UV projection for poly meshes.
 *
 * UVs are stored per triangle corner (two floats per index), matching the
 * faceted vertex layout used by the viewport and exporters. That lets box and
 * cylindrical projections keep hard seams without duplicating mesh vertices.
 *
 * atlas groups triangles by their dominant face normal and packs the six
 * directions into a 3x2 page, so a merged or CSG result gets non-overlapping
 * charts that a texture or bake can use.
 */

import type { PolyMesh } from "./lowpoly";
import type { Vec3 } from "./types";

export const UV_MODES = ["box", "planar", "cylindrical", "spherical", "atlas"] as const;
export type UvMode = (typeof UV_MODES)[number];

export const UV_AXES = ["x", "y", "z"] as const;
export type UvAxis = (typeof UV_AXES)[number];

export function isUvMode(value: unknown): value is UvMode {
  return typeof value === "string" && (UV_MODES as readonly string[]).includes(value);
}

export type UvOptions = {
  mode?: UvMode;
  axis?: UvAxis;
  /** Texture tiles per meter for world-space projections. */
  density?: number;
};

type Face = {
  corners: Vec3[];
  normal: Vec3;
};

type Chart = {
  axis: UvAxis;
  sign: number;
  faces: number[];
  min: [number, number];
  max: [number, number];
};

function bounds(mesh: PolyMesh) {
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < mesh.positions.length; i += 3) {
    for (let axis = 0; axis < 3; axis += 1) {
      min[axis] = Math.min(min[axis], mesh.positions[i + axis]);
      max[axis] = Math.max(max[axis], mesh.positions[i + axis]);
    }
  }
  const safeMin = min.map((value) => (Number.isFinite(value) ? value : 0)) as Vec3;
  const safeMax = max.map((value) => (Number.isFinite(value) ? value : 0)) as Vec3;
  return {
    min: safeMin,
    max: safeMax,
    center: safeMin.map((value, axis) => (value + safeMax[axis]) / 2) as Vec3,
    size: safeMin.map((value, axis) => Math.max(0.0001, safeMax[axis] - value)) as Vec3,
  };
}

function facesOf(mesh: PolyMesh): Face[] {
  const faces: Face[] = [];
  const { positions, indices } = mesh;
  for (let t = 0; t + 2 < indices.length; t += 3) {
    const corners = [0, 1, 2].map((offset) => {
      const index = indices[t + offset] * 3;
      return [positions[index], positions[index + 1], positions[index + 2]] as Vec3;
    });
    const [a, b, c] = corners;
    const ab: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const ac: Vec3 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const normal: Vec3 = [
      ab[1] * ac[2] - ab[2] * ac[1],
      ab[2] * ac[0] - ab[0] * ac[2],
      ab[0] * ac[1] - ab[1] * ac[0],
    ];
    const length = Math.hypot(normal[0], normal[1], normal[2]) || 1;
    faces.push({
      corners,
      normal: [normal[0] / length, normal[1] / length, normal[2] / length],
    });
  }
  return faces;
}

function dominantAxis(normal: Vec3): { axis: UvAxis; sign: number } {
  const [x, y, z] = normal.map(Math.abs);
  if (y >= x && y >= z) return { axis: "y", sign: normal[1] < 0 ? -1 : 1 };
  if (x >= z) return { axis: "x", sign: normal[0] < 0 ? -1 : 1 };
  return { axis: "z", sign: normal[2] < 0 ? -1 : 1 };
}

function planePoint(point: Vec3, axis: UvAxis, sign: number): [number, number] {
  let u: number;
  let v: number;
  if (axis === "x") {
    u = point[2];
    v = point[1];
  } else if (axis === "y") {
    u = point[0];
    v = point[2];
  } else {
    u = point[0];
    v = point[1];
  }
  return [sign < 0 ? -u : u, v];
}

/** Pull a triangle's longitude values across the seam so it spans less than half a revolution. */
function unwrapSeam(values: number[], span: number): number[] {
  if (values.length < 2) return values;
  const min = Math.min(...values);
  const max = Math.max(...values);
  if (max - min <= span / 2) return values;
  return values.map((value) => (value < span / 2 ? value + span : value));
}

function round(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

export function projectUvs(
  mesh: PolyMesh,
  options: UvOptions = {},
): { uvs: number[]; charts: number } | { error: string } {
  const mode = options.mode && isUvMode(options.mode) ? options.mode : "box";
  const axis = options.axis === "x" || options.axis === "y" || options.axis === "z" ? options.axis : "y";
  const density = Math.min(20, Math.max(0.05, Number(options.density) || 1));
  const faces = facesOf(mesh);
  if (!faces.length) return { error: "UV projection needs at least one triangle" };
  const fit = bounds(mesh);
  const uvs: number[] = new Array(mesh.indices.length * 2).fill(0);

  if (mode === "atlas") {
    const order = ["x+", "x-", "y+", "y-", "z+", "z-"] as const;
    const charts = new Map<string, Chart>();
    const keyOf = (axisId: UvAxis, sign: number) => `${axisId}${sign > 0 ? "+" : "-"}`;
    for (const [index, face] of faces.entries()) {
      const { axis: faceAxis, sign } = dominantAxis(face.normal);
      const key = keyOf(faceAxis, sign);
      let chart = charts.get(key);
      if (!chart) {
        chart = { axis: faceAxis, sign, faces: [], min: [Infinity, Infinity], max: [-Infinity, -Infinity] };
        charts.set(key, chart);
      }
      chart.faces.push(index);
      for (const corner of face.corners) {
        const [u, v] = planePoint(corner, faceAxis, sign);
        chart.min[0] = Math.min(chart.min[0], u);
        chart.min[1] = Math.min(chart.min[1], v);
        chart.max[0] = Math.max(chart.max[0], u);
        chart.max[1] = Math.max(chart.max[1], v);
      }
    }
    const cellW = 1 / 3;
    const cellH = 1 / 2;
    const padding = 0.025;
    for (const [rank, key] of order.entries()) {
      const chart = charts.get(key);
      if (!chart) continue;
      const spanU = Math.max(0.0001, chart.max[0] - chart.min[0]);
      const spanV = Math.max(0.0001, chart.max[1] - chart.min[1]);
      const scale = Math.min((cellW - padding * 2) / spanU, (cellH - padding * 2) / spanV);
      const originU = (rank % 3) * cellW + padding;
      const originV = Math.floor(rank / 3) * cellH + padding;
      const usedW = spanU * scale;
      const usedH = spanV * scale;
      for (const faceIndex of chart.faces) {
        const face = faces[faceIndex];
        for (const [corner, point] of face.corners.entries()) {
          const [u, v] = planePoint(point, chart.axis, chart.sign);
          const offset = (faceIndex * 3 + corner) * 2;
          uvs[offset] = round(originU + (u - chart.min[0]) * scale + (cellW - padding * 2 - usedW) / 2);
          uvs[offset + 1] = round(originV + (v - chart.min[1]) * scale + (cellH - padding * 2 - usedH) / 2);
        }
      }
    }
    return { uvs, charts: charts.size };
  }

  for (const [faceIndex, face] of faces.entries()) {
    let pairs: Array<[number, number]>;
    if (mode === "cylindrical") {
      const radius = Math.max(fit.size[0], fit.size[2]) / 2;
      const span = 2 * Math.PI * radius * density;
      const longitudes = face.corners.map((point) => {
        const angle = Math.atan2(point[0] - fit.center[0], point[2] - fit.center[2]);
        return ((angle + Math.PI) / (2 * Math.PI)) * span;
      });
      const unwrapped = unwrapSeam(longitudes, span);
      pairs = face.corners.map((point, index) => [
        unwrapped[index],
        (point[1] - fit.min[1]) * density,
      ]);
    } else if (mode === "spherical") {
      const radius = Math.max(fit.size[0], fit.size[1], fit.size[2]) / 2;
      const span = 2 * Math.PI * radius * density;
      const longitudes = face.corners.map((point) => {
        const angle = Math.atan2(point[2] - fit.center[2], point[0] - fit.center[0]);
        return ((angle + Math.PI) / (2 * Math.PI)) * span;
      });
      const unwrapped = unwrapSeam(longitudes, span);
      pairs = face.corners.map((point, index) => {
        const latitude = Math.acos(Math.min(1, Math.max(-1, (point[1] - fit.center[1]) / Math.max(0.0001, radius))));
        return [unwrapped[index], (1 - latitude / Math.PI) * Math.PI * radius * density];
      });
    } else {
      const projection = mode === "planar"
        ? { axis, sign: 1 }
        : { ...dominantAxis(face.normal) };
      pairs = face.corners.map((point) => {
        const [u, v] = planePoint(point, projection.axis, mode === "planar" ? 1 : projection.sign);
        return [(u - (projection.axis === "x" ? fit.center[2] : fit.center[0])) * density + 0.5,
          (v - (projection.axis === "y" ? fit.center[2] : fit.center[1])) * density + 0.5];
      });
    }
    for (const [corner, [u, v]] of pairs.entries()) {
      const offset = (faceIndex * 3 + corner) * 2;
      uvs[offset] = round(u);
      uvs[offset + 1] = round(v);
    }
  }

  return { uvs, charts: 0 };
}
