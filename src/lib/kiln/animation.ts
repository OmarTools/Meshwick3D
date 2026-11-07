import {
  MAX_KEYFRAMES,
  clamp,
  hex,
  vec3,
  type AnimationDoc,
  type AnimationProperty,
  type AnimationTrack,
  type AnimationValue,
  type SceneNode,
  type Vec3,
} from "./types";

export const ANIMATION_LABELS: Record<AnimationProperty, string> = {
  position: "Position",
  rotation: "Rotation",
  scale: "Scale",
  color: "Color",
  opacity: "Opacity",
};

export function animationValue(node: SceneNode, property: AnimationProperty): AnimationValue {
  if (property === "color") return node.material.color;
  if (property === "opacity") return node.material.opacity;
  if (property === "position") return [...node.position];
  if (property === "rotation") return [...node.rotation];
  return [...node.scale];
}

function normalizeValue(property: AnimationProperty, value: AnimationValue, fallback: AnimationValue): AnimationValue {
  if (property === "color") return hex(value, String(fallback));
  if (property === "opacity") {
    return typeof value === "number" ? clamp(value, 0.15, 1, Number(fallback) || 1) : Number(fallback) || 1;
  }
  return vec3(value, -720, 720) ?? vec3(fallback, -720, 720) ?? [0, 0, 0];
}

export function addKeyframe(
  animation: AnimationDoc,
  node: SceneNode,
  property: AnimationProperty,
  time: number,
  value?: AnimationValue,
): AnimationDoc {
  const t = Math.round(clamp(time, 0, animation.duration, 0) * 1000) / 1000;
  const nextValue = normalizeValue(property, value ?? animationValue(node, property), animationValue(node, property));
  const existing = animation.tracks.find((track) => track.nodeId === node.id && track.property === property);
  const keys = (existing?.keys ?? []).filter((key) => Math.abs(key.t - t) > 0.0001);
  keys.push({ t, value: nextValue });
  keys.sort((a, b) => a.t - b.t);
  const track: AnimationTrack = {
    nodeId: node.id,
    property,
    keys: keys.slice(-MAX_KEYFRAMES),
  };
  const tracks = existing
    ? animation.tracks.map((item) => (item === existing ? track : item))
    : [...animation.tracks, track];
  return { ...animation, tracks };
}

export function removeTrack(animation: AnimationDoc, nodeId: string, property: AnimationProperty): AnimationDoc {
  return {
    ...animation,
    tracks: animation.tracks.filter((track) => track.nodeId !== nodeId || track.property !== property),
  };
}

export function pruneAnimation(animation: AnimationDoc, liveNodeIds: Iterable<string>): AnimationDoc {
  const live = new Set(liveNodeIds);
  return { ...animation, tracks: animation.tracks.filter((track) => live.has(track.nodeId)) };
}

function sortedKeys(track: AnimationTrack) {
  return track.keys.slice().sort((a, b) => a.t - b.t);
}

function sampleVector(track: AnimationTrack, time: number): Vec3 {
  const keys = sortedKeys(track);
  if (!keys.length) return [0, 0, 0];
  if (time <= keys[0].t) return vec3(keys[0].value, -720, 720) ?? [0, 0, 0];
  if (time >= keys[keys.length - 1].t) return vec3(keys[keys.length - 1].value, -720, 720) ?? [0, 0, 0];
  const right = keys.findIndex((key) => key.t >= time);
  const a = keys[right - 1];
  const b = keys[right];
  const span = b.t - a.t;
  const t = span <= 0 ? 0 : (time - a.t) / span;
  const av = vec3(a.value, -720, 720) ?? [0, 0, 0];
  const bv = vec3(b.value, -720, 720) ?? [0, 0, 0];
  return [
    av[0] + (bv[0] - av[0]) * t,
    av[1] + (bv[1] - av[1]) * t,
    av[2] + (bv[2] - av[2]) * t,
  ];
}

function sampleNumber(track: AnimationTrack, time: number): number {
  const keys = sortedKeys(track);
  if (!keys.length) return 1;
  if (time <= keys[0].t) return Number(keys[0].value) || 0;
  if (time >= keys[keys.length - 1].t) return Number(keys[keys.length - 1].value) || 0;
  const right = keys.findIndex((key) => key.t >= time);
  const a = keys[right - 1];
  const b = keys[right];
  const span = b.t - a.t;
  const t = span <= 0 ? 0 : (time - a.t) / span;
  const av = Number(a.value) || 0;
  const bv = Number(b.value) || 0;
  return av + (bv - av) * t;
}

function colorRgb(value: string): [number, number, number] {
  const raw = value.replace("#", "");
  const n = Number.parseInt(raw.length === 3 ? raw.split("").map((part) => part + part).join("") : raw, 16);
  if (!Number.isFinite(n)) return [210, 193, 171];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function sampleColor(track: AnimationTrack, time: number): string {
  const keys = sortedKeys(track);
  if (!keys.length) return "#d2c1ab";
  if (time <= keys[0].t) return hex(keys[0].value, "#d2c1ab");
  if (time >= keys[keys.length - 1].t) return hex(keys[keys.length - 1].value, "#d2c1ab");
  const right = keys.findIndex((key) => key.t >= time);
  const a = keys[right - 1];
  const b = keys[right];
  const span = b.t - a.t;
  const t = span <= 0 ? 0 : (time - a.t) / span;
  const av = colorRgb(hex(a.value, "#d2c1ab"));
  const bv = colorRgb(hex(b.value, "#d2c1ab"));
  const channel = (index: number) => Math.round(av[index] + (bv[index] - av[index]) * t).toString(16).padStart(2, "0");
  return `#${channel(0)}${channel(1)}${channel(2)}`;
}

/** Returns a display-only node with animated values applied. Persisted nodes stay untouched. */
export function sampleNode(node: SceneNode, animation: AnimationDoc, time: number): SceneNode {
  const tracks = animation.tracks.filter((track) => track.nodeId === node.id);
  if (!tracks.length) return node;
  const next: SceneNode = { ...node };
  let materialChanged = false;
  for (const track of tracks) {
    if (track.property === "position") next.position = sampleVector(track, time);
    else if (track.property === "rotation") next.rotation = sampleVector(track, time);
    else if (track.property === "scale") next.scale = sampleVector(track, time);
    else if (node.kind !== "model" && (track.property === "color" || track.property === "opacity")) {
      if (!materialChanged) {
        next.material = { ...node.material };
        materialChanged = true;
      }
      if (track.property === "color") next.material.color = sampleColor(track, time);
      else next.material.opacity = Math.max(0.15, Math.min(1, sampleNumber(track, time)));
    }
  }
  return next;
}
