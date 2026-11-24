import { kitParts, type Part } from "./kits";
import { extrudeProfile, latheProfile } from "./profiles";
import { lowpolyMesh } from "./lowpoly";
import { rotateEuler } from "./pivot";
import type { SceneNode, Vec3 } from "./types";

export type Box = { min: Vec3; max: Vec3 };


function corners(box: Box): Vec3[] {
  const [x0, y0, z0] = box.min;
  const [x1, y1, z1] = box.max;
  return [
    [x0, y0, z0],
    [x1, y0, z0],
    [x0, y1, z0],
    [x1, y1, z0],
    [x0, y0, z1],
    [x1, y0, z1],
    [x0, y1, z1],
    [x1, y1, z1],
  ];
}

function fromPoints(points: Vec3[]): Box {
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const p of points) {
    for (let i = 0; i < 3; i += 1) {
      min[i] = Math.min(min[i], p[i]);
      max[i] = Math.max(max[i], p[i]);
    }
  }
  return { min, max };
}

function unionBox(a: Box, b: Box): Box {
  return {
    min: [Math.min(a.min[0], b.min[0]), Math.min(a.min[1], b.min[1]), Math.min(a.min[2], b.min[2])],
    max: [Math.max(a.max[0], b.max[0]), Math.max(a.max[1], b.max[1]), Math.max(a.max[2], b.max[2])],
  };
}

function transformBox(box: Box, scale: Vec3, rotation: Vec3, offset: Vec3, pivot: Vec3 = [0, 0, 0]): Box {
  return fromPoints(
    corners(box).map(([x, y, z]) => {
      const local: Vec3 = [x - pivot[0], y - pivot[1], z - pivot[2]];
      const rotated = rotateEuler([local[0] * scale[0], local[1] * scale[1], local[2] * scale[2]], rotation);
      return [rotated[0] + pivot[0] + offset[0], rotated[1] + pivot[1] + offset[1], rotated[2] + pivot[2] + offset[2]] as Vec3;
    }),
  );
}

/** A part's geometry box around its own origin, before the part transform. */
function partBox(part: Part): Box {
  switch (part.geo) {
    case "box": {
      const [w = 1, h = 1, d = 1] = part.args;
      return { min: [-w / 2, -h / 2, -d / 2], max: [w / 2, h / 2, d / 2] };
    }
    case "sphere":
    case "icosa": {
      const r = part.args[0] ?? 0.5;
      return { min: [-r, -r, -r], max: [r, r, r] };
    }
    case "cylinder": {
      const r = Math.max(part.args[0] ?? 0.4, part.args[1] ?? 0.4);
      const h = part.args[2] ?? 1;
      return { min: [-r, -h / 2, -r], max: [r, h / 2, r] };
    }
    case "cone": {
      const r = part.args[0] ?? 0.45;
      const h = part.args[1] ?? 1;
      return { min: [-r, -h / 2, -r], max: [r, h / 2, r] };
    }
    case "torus": {
      const r = part.args[0] ?? 0.4;
      const tube = part.args[1] ?? 0.12;
      return { min: [-r - tube, -r - tube, -tube], max: [r + tube, r + tube, tube] };
    }
    case "lathe": {
      const points = latheProfile(part.lathe ?? "bowl");
      const r = Math.max(...points.map(([x]) => x));
      const h = Math.max(...points.map(([, y]) => y));
      return { min: [-r, 0, -r], max: [r, h, r] };
    }
    default:
      return { min: [-0.5, -0.5, -0.5], max: [0.5, 0.5, 0.5] };
  }
}

function latheBox(node: SceneNode): Box {
  const points = node.profile?.points ?? latheProfile(node.shape);
  const r = Math.max(...points.map(([x]) => x));
  const h = Math.max(...points.map(([, y]) => y));
  return { min: [-r, 0, -r], max: [r, h, r] };
}

/** A drawn outline keeps its proportions; the geometry is base-seated and x-centred. */
function extrudeBox(node: SceneNode): Box {
  const base = extrudeProfile(node.shape);
  const points = node.profile?.points ?? base.points;
  const depth = node.profile?.depth ?? base.depth;
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  const width = Math.max(...xs) - Math.min(...xs);
  const height = Math.max(...ys) - Math.min(...ys);
  return { min: [-width / 2, 0, -depth / 2], max: [width / 2, height, depth / 2] };
}

function lowpolyBox(node: SceneNode): Box {
  const mesh = node.mesh ?? lowpolyMesh(node.shape);
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < mesh.positions.length; i += 3) {
    for (let axis = 0; axis < 3; axis += 1) {
      const value = mesh.positions[i + axis] ?? 0;
      min[axis] = Math.min(min[axis], value);
      max[axis] = Math.max(max[axis], value);
    }
  }
  if (!Number.isFinite(min[0])) return { min: [-0.5, 0, -0.5], max: [0.5, 1, 0.5] };
  return { min, max };
}

/** Node-local box before scale and rotation. Every shape sits with its base at y=0. */
export function localBox(node: SceneNode): Box {
  if (node.kind === "model") {
    const size = node.model?.size ?? [1, 1, 1];
    return { min: [-size[0] / 2, 0, -size[2] / 2], max: [size[0] / 2, size[1], size[2] / 2] };
  }
  if (node.kind === "kit") {
    const parts = kitParts(node.shape);
    if (!parts.length) return { min: [-0.6, 0, -0.6], max: [0.6, 1.4, 0.6] };
    let acc: Box | null = null;
    for (const part of parts) {
      const box = transformBox(partBox(part), part.scale ?? [1, 1, 1], part.rotation, part.position);
      acc = acc ? unionBox(acc, box) : box;
    }
    return acc ?? { min: [-0.6, 0, -0.6], max: [0.6, 1.4, 0.6] };
  }
  if (node.kind === "lathe") return latheBox(node);
  if (node.kind === "extrude") return extrudeBox(node);
  if (node.kind === "lowpoly") return lowpolyBox(node);

  const p = node.params;
  switch (node.shape) {
    case "box": {
      const w = p.width ?? 1;
      const h = p.height ?? 1;
      const d = p.depth ?? 1;
      return { min: [-w / 2, 0, -d / 2], max: [w / 2, h, d / 2] };
    }
    case "sphere":
    case "icosa":
    case "dodeca": {
      const r = p.radius ?? 0.5;
      return { min: [-r, 0, -r], max: [r, 2 * r, r] };
    }
    case "ring": {
      const r = p.radius ?? 0.45;
      return { min: [-r, 0, -r], max: [r, 0, r] };
    }
    case "cylinder":
    case "cone": {
      const r = node.shape === "cone" ? (p.radius ?? 0.45) : Math.max(p.radiusTop ?? 0.4, p.radiusBottom ?? 0.4);
      const h = p.height ?? 1;
      return { min: [-r, 0, -r], max: [r, h, r] };
    }
    case "torus": {
      const r = p.radius ?? 0.42;
      const tube = p.tube ?? 0.12;
      return { min: [-r - tube, 0, -tube], max: [r + tube, 2 * (r + tube), tube] };
    }
    case "plane": {
      const w = p.width ?? 2;
      const d = p.depth ?? 2;
      return { min: [-w / 2, 0, -d / 2], max: [w / 2, 0, d / 2] };
    }
    case "capsule": {
      const r = p.radius ?? 0.22;
      const h = (p.length ?? 0.7) + 2 * r;
      return { min: [-r, 0, -r], max: [r, h, r] };
    }
    default:
      return { min: [-0.5, 0, -0.5], max: [0.5, 1, 0.5] };
  }
}

/** Axis-aligned size in meters after the node scale. */
export function boundsSize(node: SceneNode): Vec3 {
  const box = localBox(node);
  return [
    (box.max[0] - box.min[0]) * Math.abs(node.scale[0]),
    (box.max[1] - box.min[1]) * Math.abs(node.scale[1]),
    (box.max[2] - box.min[2]) * Math.abs(node.scale[2]),
  ];
}

/** World-space box after scale, rotation, pivot, and position. */
export function nodeWorldBox(node: SceneNode): Box {
  return transformBox(localBox(node), node.scale, node.rotation, node.position, node.pivot);
}

export function sceneWorldBox(nodes: readonly SceneNode[], visibleOnly = true): Box | null {
  let acc: Box | null = null;
  for (const node of nodes) {
    if (visibleOnly && !node.visible) continue;
    const box = nodeWorldBox(node);
    acc = acc ? unionBox(acc, box) : box;
  }
  return acc;
}
