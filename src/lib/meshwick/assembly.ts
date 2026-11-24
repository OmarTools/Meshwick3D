import { localBox, nodeWorldBox, type Box } from "./bounds";
import { rotateEuler } from "./pivot";
import { estimateTris, type SceneDoc, type SceneNode, type Vec3 } from "./types";

/** An oriented box in world space: the shape a rotated node actually occupies. */
export type OrientedBox = { center: Vec3; half: Vec3; axes: [Vec3, Vec3, Vec3] };

export const BOX_FACES = ["left", "right", "front", "back", "top", "bottom"] as const;
export type BoxFace = (typeof BOX_FACES)[number];

/** A world-space box face: outward normal, a point on the plane, and its in-plane axes. */
export type FaceFrame = { normal: Vec3; point: Vec3; across: [Vec3, Vec3] };

export type AssemblyPart = {
  id: string;
  name: string;
  /** World-space axis-aligned bounds of the oriented box, for spacing and framing. */
  bounds: Box;
  size: Vec3;
  triangles: number;
  /** Parts whose oriented boxes touch or overlap this one. */
  touching: string[];
  floating: boolean;
  belowGround: boolean;
};

export type AssemblyOverlap = {
  a: string;
  b: string;
  /** Penetration along the minimum separating axis, in meters. */
  depth: number;
  axis: Vec3;
};

export type AssemblyReport = {
  tolerance: number;
  parts: AssemblyPart[];
  overlaps: AssemblyOverlap[];
  floating: string[];
  belowGround: string[];
};

const EPS = 1e-9;

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function unit(vector: Vec3): Vec3 | null {
  const length = Math.hypot(vector[0], vector[1], vector[2]);
  if (length < 1e-6) return null;
  return [vector[0] / length, vector[1] / length, vector[2] / length];
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/**
 * Fit an oriented box to a node. The local box already follows the mesh's real
 * extents (primitive dimensions, drawn profiles, custom vertices); rotation and
 * scale then orient it, so yaw-rotated props are not treated as their AABB.
 */
export function orientedBox(node: SceneNode): OrientedBox {
  const box = localBox(node);
  const pivot = node.pivot;
  const scale: Vec3 = [Math.abs(node.scale[0]), Math.abs(node.scale[1]), Math.abs(node.scale[2])];
  const localCenter: Vec3 = [
    (box.min[0] + box.max[0]) / 2 - pivot[0],
    (box.min[1] + box.max[1]) / 2 - pivot[1],
    (box.min[2] + box.max[2]) / 2 - pivot[2],
  ];
  const rotated = rotateEuler(
    [localCenter[0] * node.scale[0], localCenter[1] * node.scale[1], localCenter[2] * node.scale[2]],
    node.rotation,
  );
  return {
    center: [rotated[0] + pivot[0] + node.position[0], rotated[1] + pivot[1] + node.position[1], rotated[2] + pivot[2] + node.position[2]],
    half: [
      Math.max(EPS, ((box.max[0] - box.min[0]) / 2) * scale[0]),
      Math.max(EPS, ((box.max[1] - box.min[1]) / 2) * scale[1]),
      Math.max(EPS, ((box.max[2] - box.min[2]) / 2) * scale[2]),
    ],
    axes: [rotateEuler([1, 0, 0], node.rotation), rotateEuler([0, 1, 0], node.rotation), rotateEuler([0, 0, 1], node.rotation)],
  };
}

/** Half-width of an oriented box measured along an arbitrary world axis. */
export function boxSupport(box: OrientedBox, axis: Vec3): number {
  return (
    box.half[0] * Math.abs(dot(axis, box.axes[0])) +
    box.half[1] * Math.abs(dot(axis, box.axes[1])) +
    box.half[2] * Math.abs(dot(axis, box.axes[2]))
  );
}

/**
 * Face plane in the target's own axes. A face on a rotated box follows its
 * rotation, so right/left are its local X faces, top/bottom its local Y faces,
 * and back/front its local Z faces.
 */
export function boxFace(box: OrientedBox, face: BoxFace): FaceFrame {
  const index = face === "left" || face === "right" ? 0 : face === "bottom" || face === "top" ? 1 : 2;
  const sign = face === "right" || face === "top" || face === "back" ? 1 : -1;
  const normal: Vec3 = [box.axes[index][0] * sign, box.axes[index][1] * sign, box.axes[index][2] * sign];
  const point: Vec3 = [
    box.center[0] + normal[0] * box.half[index],
    box.center[1] + normal[1] * box.half[index],
    box.center[2] + normal[2] * box.half[index],
  ];
  const across: [Vec3, Vec3] =
    index === 0 ? [box.axes[1], box.axes[2]] : index === 1 ? [box.axes[0], box.axes[2]] : [box.axes[0], box.axes[1]];
  return { normal, point, across };
}

/**
 * Separating-axis test over the 15 candidate axes of two oriented boxes.
 * A positive gap is clear space between them; a negative gap is penetration.
 */
export function boxGap(a: OrientedBox, b: OrientedBox): { gap: number; axis: Vec3 } {
  const delta: Vec3 = [b.center[0] - a.center[0], b.center[1] - a.center[1], b.center[2] - a.center[2]];
  const axes: Vec3[] = [...a.axes, ...b.axes];
  for (const axis of a.axes) for (const other of b.axes) axes.push(cross(axis, other));
  let gap = -Infinity;
  let bestAxis: Vec3 = [1, 0, 0];
  for (const raw of axes) {
    const axis = unit(raw);
    if (!axis) continue;
    const separation = Math.abs(dot(delta, axis)) - boxSupport(a, axis) - boxSupport(b, axis);
    if (separation > gap) {
      gap = separation;
      bestAxis = axis;
    }
    if (gap > 0) break;
  }
  return { gap, axis: bestAxis };
}

/** LOD alternates are hidden copies of the same mesh, so they are not separate parts. */
export function isLodAlternate(scene: SceneDoc, node: SceneNode): boolean {
  for (const lod of scene.lods) {
    const level = lod.levels[0];
    if (!level) continue;
    if (level.nodeId === node.id) continue;
    if (lod.levels.some((entry) => entry.nodeId === node.id)) return true;
  }
  return false;
}

export function assemblyReport(nodes: readonly SceneNode[], tolerance: number): AssemblyReport {
  const boxes = new Map(nodes.map((node) => [node.id, orientedBox(node)]));
  const parts: AssemblyPart[] = nodes.map((node) => {
    const bounds = nodeWorldBox(node);
    return {
      id: node.id,
      name: node.name,
      bounds,
      size: [bounds.max[0] - bounds.min[0], bounds.max[1] - bounds.min[1], bounds.max[2] - bounds.min[2]],
      triangles: Math.round(estimateTris(node)),
      touching: [],
      floating: false,
      belowGround: bounds.min[1] < -tolerance,
    };
  });
  const byId = new Map(parts.map((part) => [part.id, part]));
  const overlaps: AssemblyOverlap[] = [];

  for (let a = 0; a < nodes.length; a += 1) {
    for (let b = a + 1; b < nodes.length; b += 1) {
      const left = byId.get(nodes[a].id);
      const right = byId.get(nodes[b].id);
      if (!left || !right) continue;
      const result = boxGap(boxes.get(nodes[a].id)!, boxes.get(nodes[b].id)!);
      if (!Number.isFinite(result.gap)) continue;
      if (result.gap <= tolerance) {
        left.touching.push(right.id);
        right.touching.push(left.id);
      }
      if (result.gap < -tolerance) {
        overlaps.push({
          a: left.id,
          b: right.id,
          depth: round(-result.gap),
          axis: result.axis.map(round) as Vec3,
        });
      }
    }
  }

  for (const part of parts) {
    part.floating = part.bounds.min[1] > tolerance && part.touching.length === 0;
  }

  return {
    tolerance,
    parts,
    overlaps,
    floating: parts.filter((part) => part.floating).map((part) => part.id),
    belowGround: parts.filter((part) => part.belowGround).map((part) => part.id),
  };
}

export function assemblySummary(report: AssemblyReport): string {
  const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;
  const lines = [
    `${plural(report.parts.length, "part")} checked at ${report.tolerance} m tolerance: ${plural(report.floating.length, "floating part")}, ${plural(report.overlaps.length, "overlap")}, ${plural(report.belowGround.length, "part")} below ground`,
  ];
  for (const part of report.parts) {
    const flags = [part.floating ? "floating" : "", part.belowGround ? "below-ground" : ""].filter(Boolean).join(",");
    lines.push(
      `- ${part.id} ${part.name} size=${part.size.map((n) => n.toFixed(2)).join("x")} tris=${part.triangles} touching=${part.touching.join(",") || "-"}${flags ? ` ${flags}` : ""}`,
    );
  }
  for (const overlap of report.overlaps) {
    lines.push(`- overlap ${overlap.a}/${overlap.b}: ${overlap.depth.toFixed(2)} m on ${overlap.axis.map((n) => n.toFixed(2)).join(",")}`);
  }
  return lines.join("\n");
}
