import type { ProfilePoint, SceneProfile } from "./types";

export function latheProfile(preset: string): [number, number][] {
  switch (preset) {
    case "vase":
      return [
        [0.02, 0],
        [0.26, 0],
        [0.32, 0.08],
        [0.2, 0.48],
        [0.3, 0.95],
        [0.16, 1.2],
        [0.2, 1.32],
      ];
    case "bowl":
      return [
        [0.02, 0],
        [0.4, 0.02],
        [0.5, 0.22],
        [0.34, 0.38],
      ];
    case "bottle":
      return [
        [0.02, 0],
        [0.2, 0],
        [0.22, 0.06],
        [0.18, 0.5],
        [0.07, 0.68],
        [0.065, 0.98],
        [0.1, 1.06],
      ];
    case "urn":
      return [
        [0.02, 0],
        [0.18, 0],
        [0.32, 0.16],
        [0.26, 0.55],
        [0.36, 0.9],
        [0.14, 1.08],
      ];
    case "chalice":
      return [
        [0.16, 0],
        [0.22, 0.04],
        [0.07, 0.1],
        [0.045, 0.48],
        [0.18, 0.6],
        [0.28, 0.8],
        [0.2, 0.88],
      ];
    default:
      return [
        [0.02, 0],
        [0.3, 0],
        [0.34, 0.25],
        [0.18, 0.6],
      ];
  }
}

export type ExtrudePreset = { points: ProfilePoint[]; depth: number };

/** Preset silhouettes in metres around the base centre, before the node transform. */
export function extrudeProfile(preset: string): ExtrudePreset {
  switch (preset) {
    case "house":
      return {
        points: [[-0.7, 0], [0.7, 0], [0.7, 0.72], [0, 1.22], [-0.7, 0.72]],
        depth: 1.15,
      };
    case "wall":
      return {
        points: [[-1.1, 0], [1.1, 0], [1.1, 1.15], [-1.1, 1.15]],
        depth: 0.18,
      };
    case "gem":
      return {
        points: [[0, 0], [0.28, 0.22], [0.16, 0.7], [0, 0.96], [-0.16, 0.7], [-0.28, 0.22]],
        depth: 0.36,
      };
    case "plaque":
      return {
        points: [
          [-0.55, 0.08],
          [-0.47, 0],
          [0.47, 0],
          [0.55, 0.08],
          [0.55, 0.62],
          [0.47, 0.7],
          [-0.47, 0.7],
          [-0.55, 0.62],
        ],
        depth: 0.08,
      };
    case "wedge":
      return { points: [[-0.7, 0], [0.7, 0], [-0.7, 0.7]], depth: 0.8 };
    default: {
      const points: ProfilePoint[] = [];
      for (let i = 0; i < 10; i += 1) {
        const radius = i % 2 === 0 ? 0.62 : 0.26;
        const angle = (i / 10) * Math.PI * 2 - Math.PI / 2;
        points.push([
          Math.round(Math.cos(angle) * radius * 1000) / 1000,
          Math.round(Math.sin(angle) * radius * 1000) / 1000,
        ]);
      }
      return { points, depth: 0.16 };
    }
  }
}

/** The editable starting profile for a preset, before any sketch override. */
export function baseProfile(kind: "lathe" | "extrude", preset: string): SceneProfile {
  if (kind === "lathe") return { points: latheProfile(preset), segments: 20 };
  const { points, depth } = extrudeProfile(preset);
  return { points, depth, bevel: 0.025, segments: 6 };
}
