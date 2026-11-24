import * as THREE from "three";
import { extrudeProfile } from "@/lib/meshwick/profiles";
import type { ProfilePoint, SceneProfile } from "@/lib/meshwick/types";

function shapeFromPoints(points: ProfilePoint[]): THREE.Shape {
  const shape = new THREE.Shape();
  points.forEach(([x, y], index) => {
    if (index === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  });
  shape.closePath();
  return shape;
}

function pathFromPoints(points: ProfilePoint[]): THREE.Path {
  const path = new THREE.Path();
  points.forEach(([x, y], index) => {
    if (index === 0) path.moveTo(x, y);
    else path.lineTo(x, y);
  });
  path.closePath();
  return path;
}

export function buildExtrude(preset: string, profile?: SceneProfile): THREE.BufferGeometry {
  const base = extrudeProfile(preset);
  const points = profile?.points.length ? profile.points : base.points;
  const depth = profile?.depth ?? base.depth;
  const bevel = profile?.bevel ?? 0.025;
  const shape = shapeFromPoints(points);
  for (const hole of profile?.holes ?? []) {
    if (hole.length >= 3) shape.holes.push(pathFromPoints(hole));
  }
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel * 0.8,
    bevelSegments: 1,
    curveSegments: profile?.segments ?? 6,
  });
  geo.computeBoundingBox();
  const box = geo.boundingBox;
  if (box) geo.translate(-(box.min.x + box.max.x) / 2, -box.min.y, -(box.min.z + box.max.z) / 2);
  return geo;
}
