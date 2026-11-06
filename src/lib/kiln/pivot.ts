import type { SceneNode, Vec3 } from "./types";

const RAD = Math.PI / 180;

/** three.js Euler XYZ rotation of a point. */
export function rotateEuler(v: Vec3, deg: Vec3): Vec3 {
  const rx = deg[0] * RAD;
  const ry = deg[1] * RAD;
  const rz = deg[2] * RAD;
  const a = Math.cos(rx);
  const b = Math.sin(rx);
  const c = Math.cos(ry);
  const d = Math.sin(ry);
  const e = Math.cos(rz);
  const f = Math.sin(rz);
  return [
    c * e * v[0] - c * f * v[1] + d * v[2],
    (a * f + b * e * d) * v[0] + (a * e - b * f * d) * v[1] - b * c * v[2],
    (b * f - a * e * d) * v[0] + (b * e + a * f * d) * v[1] + a * c * v[2],
  ];
}

/** The point rotation and scale happen around, in world meters. */
export function worldPivot(node: Pick<SceneNode, "position" | "pivot">): Vec3 {
  return [
    node.position[0] + node.pivot[0],
    node.position[1] + node.pivot[1],
    node.position[2] + node.pivot[2],
  ];
}

/**
 * Move the pivot without moving the mesh. The node's rotation and scale stay
 * the same; position compensates for the new rotation origin.
 */
export function withPivot(node: SceneNode, pivot: Vec3): SceneNode {
  const delta: Vec3 = [
    pivot[0] - node.pivot[0],
    pivot[1] - node.pivot[1],
    pivot[2] - node.pivot[2],
  ];
  const scaled: Vec3 = [delta[0] * node.scale[0], delta[1] * node.scale[1], delta[2] * node.scale[2]];
  const rotated = rotateEuler(scaled, node.rotation);
  return {
    ...node,
    pivot,
    position: [
      node.position[0] + node.pivot[0] + rotated[0] - pivot[0],
      node.position[1] + node.pivot[1] + rotated[1] - pivot[1],
      node.position[2] + node.pivot[2] + rotated[2] - pivot[2],
    ],
  };
}
