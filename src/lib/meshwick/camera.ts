import { sceneWorldBox, nodeWorldBox } from "./bounds";
import { clamp, defaultCamera, sanitizeCamera, vec3, type CameraDoc, type SceneDoc, type Vec3 } from "./types";

export type { CameraDoc };

export function sameCamera(a: CameraDoc, b: CameraDoc): boolean {
  const target = a.target.every((n, i) => Math.abs(n - b.target[i]) < 0.03);
  return target && Math.abs(a.distance - b.distance) < 0.04 && Math.abs(a.yaw - b.yaw) < 0.35 && Math.abs(a.pitch - b.pitch) < 0.35;
}

export function fitCamera(scene: SceneDoc, yaw = 42, pitch = 28): CameraDoc {
  const box = sceneWorldBox(scene.nodes);
  if (!box) return { ...defaultCamera(), yaw, pitch };
  const center: Vec3 = [
    (box.min[0] + box.max[0]) / 2,
    (box.min[1] + box.max[1]) / 2,
    (box.min[2] + box.max[2]) / 2,
  ];
  const span = Math.hypot(box.max[0] - box.min[0], box.max[1] - box.min[1], box.max[2] - box.min[2]);
  const radius = Math.max(0.7, span / 2);
  return sanitizeCamera({
    target: center,
    distance: clamp(radius * 2.9, 2.2, 26, 8),
    yaw,
    pitch,
  });
}

export function frameNodes(scene: SceneDoc, ids: readonly string[]): CameraDoc {
  const wanted = new Set(ids);
  const nodes = scene.nodes.filter((node) => wanted.has(node.id));
  if (!nodes.length) return fitCamera(scene);
  const box = sceneWorldBox(nodes);
  if (!box) return fitCamera(scene);
  const center: Vec3 = [
    (box.min[0] + box.max[0]) / 2,
    (box.min[1] + box.max[1]) / 2,
    (box.min[2] + box.max[2]) / 2,
  ];
  const span = Math.max(box.max[0] - box.min[0], box.max[1] - box.min[1], box.max[2] - box.min[2]);
  return sanitizeCamera({
    target: center,
    distance: clamp(span * 2.6, 1.6, 20, 4),
    yaw: scene.camera.yaw,
    pitch: scene.camera.pitch,
  });
}

export function frameNode(scene: SceneDoc, id: unknown): CameraDoc {
  const node = typeof id === "string" ? scene.nodes.find((item) => item.id === id) : undefined;
  if (!node) return fitCamera(scene);
  const box = nodeWorldBox(node);
  const center: Vec3 = [
    (box.min[0] + box.max[0]) / 2,
    (box.min[1] + box.max[1]) / 2,
    (box.min[2] + box.max[2]) / 2,
  ];
  const span = Math.max(box.max[0] - box.min[0], box.max[1] - box.min[1], box.max[2] - box.min[2]);
  return sanitizeCamera({
    target: center,
    distance: clamp(span * 2.4, 1.5, 18, 3),
    yaw: 34,
    pitch: 22,
  });
}

export function turntableCameras(scene: SceneDoc, id?: string): CameraDoc[] {
  const subject = id ? scene.nodes.filter((node) => node.id === id && node.visible) : scene.nodes.filter((node) => node.visible);
  const framed: SceneDoc = subject.length ? { ...scene, nodes: subject } : scene;
  return [fitCamera(framed, 0, 14), fitCamera(framed, 90, 14), fitCamera(framed, 180, 14), fitCamera(framed, 24, 84)];
}

export function aimCamera(scene: SceneDoc, args: Record<string, unknown>): CameraDoc {
  const frame = typeof args.frame === "string" ? args.frame : "";
  let next: CameraDoc = scene.camera;
  if (frame === "fit") next = fitCamera(scene);
  else if (frame === "node") next = frameNode(scene, args.id);
  else if (frame === "front") next = fitCamera(scene, 0, 14);
  else if (frame === "back") next = fitCamera(scene, 180, 14);
  else if (frame === "right") next = fitCamera(scene, 90, 14);
  else if (frame === "left") next = fitCamera(scene, -90, 14);
  else if (frame === "top") next = fitCamera(scene, next.yaw, 86);
  else if (frame === "iso") next = fitCamera(scene, 42, 28);
  else next = { ...scene.camera };
  const target = vec3(args.target, -40, 40);
  if (target) next = { ...next, target };
  if (typeof args.yaw === "number" && Number.isFinite(args.yaw)) next = { ...next, yaw: args.yaw };
  if (typeof args.pitch === "number" && Number.isFinite(args.pitch)) next = { ...next, pitch: args.pitch };
  if (typeof args.distance === "number" && Number.isFinite(args.distance)) next = { ...next, distance: args.distance };
  if (typeof args.zoom === "number" && Number.isFinite(args.zoom) && args.zoom > 0) {
    next = { ...next, distance: next.distance / Math.min(8, Math.max(0.2, args.zoom)) };
  }
  return sanitizeCamera(next);
}
