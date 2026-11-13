import { worldMesh } from "./boolean";
import type { SceneNode, Vec3 } from "./types";

/**
 * Geometric silhouette analysis: project world-space vertices onto a vertical
 * plane at 0/45/90 degrees, measure the width of each height band, and score
 * how closely that profile matches a box, a disc, or a cone. No rendering is
 * involved, so it is deterministic and cheap enough to run on every mesh.
 */

export const SILHOUETTE_ANGLES = [0, 45, 90] as const;

export interface SilhouetteProfile {
  angle: number;
  width: number;
  height: number;
  bins: number[];
  fill: number;
}

export interface SilhouetteFlag {
  kind: string;
  angle: number;
  detail: string;
}

export interface SilhouetteReport {
  id: string;
  name: string;
  vertices: number;
  triangles: number;
  angles: SilhouetteProfile[];
  flags: SilhouetteFlag[];
  primitiveScore: number;
  verdict: string;
}

export interface SilhouetteResult {
  report?: SilhouetteReport;
  error?: string;
}

const LABELS: Record<string, string> = {
  "flat-sided": "a flat-sided box",
  round: "a disc or sphere",
  tapered: "a cone or wedge",
  jagged: "a jagged primitive",
};

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function profileAt(points: Vec3[], angleDegrees: number, bins: number): SilhouetteProfile | null {
  const angle = (angleDegrees * Math.PI) / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  let minY = Infinity;
  let maxY = -Infinity;
  for (const point of points) {
    minY = Math.min(minY, point[1]);
    maxY = Math.max(maxY, point[1]);
  }
  const height = maxY - minY;
  if (!(height > 1e-6)) return null;
  const low = new Array<number>(bins).fill(Infinity);
  const high = new Array<number>(bins).fill(-Infinity);
  for (const point of points) {
    const projected = point[0] * cos + point[2] * sin;
    const index = clamp(Math.floor(((point[1] - minY) / height) * bins), 0, bins - 1);
    low[index] = Math.min(low[index], projected);
    high[index] = Math.max(high[index], projected);
  }
  const widths = new Array<number>(bins).fill(Number.NaN);
  for (let i = 0; i < bins; i += 1) {
    if (Number.isFinite(low[i]) && Number.isFinite(high[i])) widths[i] = high[i] - low[i];
  }
  const known = widths.map((width, index) => (Number.isFinite(width) ? index : -1)).filter((index) => index >= 0);
  if (!known.length) return null;
  for (let i = 0; i < bins; i += 1) {
    if (Number.isFinite(widths[i])) continue;
    let before = -1;
    let after = -1;
    for (const index of known) {
      if (index < i) before = index;
      if (index > i && after < 0) after = index;
    }
    if (before >= 0 && after >= 0) {
      const t = (i - before) / (after - before);
      widths[i] = widths[before] + (widths[after] - widths[before]) * t;
    } else if (before >= 0) {
      widths[i] = widths[before];
    } else {
      widths[i] = widths[after];
    }
  }
  const maxWidth = Math.max(...widths);
  if (!(maxWidth > 1e-6)) return null;
  const mean = widths.reduce((sum, width) => sum + width, 0) / bins;
  return {
    angle: angleDegrees,
    width: Math.round(maxWidth * 10000) / 10000,
    height: Math.round(height * 10000) / 10000,
    bins: widths.map((width) => Math.round(width * 10000) / 10000),
    fill: Math.round((mean / maxWidth) * 10000) / 10000,
  };
}

function linearFit(values: number[]): number {
  const n = values.length;
  const meanX = (n - 1) / 2;
  const meanY = values.reduce((sum, value) => sum + value, 0) / n;
  let sxx = 0;
  let sxy = 0;
  let total = 0;
  for (let i = 0; i < n; i += 1) {
    sxx += (i - meanX) ** 2;
    sxy += (i - meanX) * (values[i] - meanY);
    total += (values[i] - meanY) ** 2;
  }
  if (sxx === 0 || total === 0) return 0;
  const slope = sxy / sxx;
  let residual = 0;
  for (let i = 0; i < n; i += 1) {
    const predicted = meanY + slope * (i - meanX);
    residual += (values[i] - predicted) ** 2;
  }
  return clamp(1 - residual / total, 0, 1);
}

function analyseProfile(profile: SilhouetteProfile): { flags: SilhouetteFlag[]; score: number; label: string } {
  const widths = profile.bins;
  const max = Math.max(...widths);
  const mean = widths.reduce((sum, width) => sum + width, 0) / widths.length;
  const variance = widths.reduce((sum, width) => sum + (width - mean) ** 2, 0) / widths.length;
  const cv = mean > 0 ? Math.sqrt(variance) / mean : 1;
  const boxScore = clamp((0.16 - cv) / 0.16, 0, 1) * clamp((mean / max - 0.7) / 0.3, 0, 1);
  const normalized = widths.map((width) => width / max);
  const circle = normalized.map((_, index) => {
    const t = (index + 0.5) / normalized.length;
    return Math.sqrt(Math.max(0, 1 - (2 * t - 1) ** 2));
  });
  const rmse = Math.sqrt(
    normalized.reduce((sum, value, index) => sum + (value - circle[index]) ** 2, 0) / normalized.length,
  );
  const roundScore = clamp(1 - rmse / 0.35, 0, 1);
  const taperScore = linearFit(widths) * (Math.min(...widths) > 0 || max > 0 ? 1 : 0);
  const jagged =
    widths.slice(1).reduce((sum, width, index) => sum + Math.abs(width - widths[index]), 0) / (widths.length - 1) / max;
  const asymmetry =
    widths.reduce((sum, width, index) => sum + Math.abs(width - widths[widths.length - 1 - index]), 0) / widths.length / max;
  const flags: SilhouetteFlag[] = [];
  if (boxScore > 0.7) {
    flags.push({
      kind: "flat-sided",
      angle: profile.angle,
      detail: `width stays within ${Math.round(cv * 100)}% across the height, reading as a box`,
    });
  }
  if (roundScore > 0.68) {
    flags.push({
      kind: "round",
      angle: profile.angle,
      detail: `the width profile follows a circular arc (${Math.round(rmse * 100)}% error)`,
    });
  }
  if (taperScore > 0.85 && max > Math.min(...widths) * 1.5) {
    flags.push({
      kind: "tapered",
      angle: profile.angle,
      detail: `width changes linearly with height (${Math.round(taperScore * 100)}% fit), reading as a cone or wedge`,
    });
  }
  if (jagged > 0.12) {
    flags.push({
      kind: "jagged",
      angle: profile.angle,
      detail: `width jumps by ${Math.round(jagged * 100)}% between bands`,
    });
  }
  if (asymmetry > 0.2) {
    flags.push({
      kind: "asymmetric",
      angle: profile.angle,
      detail: `left and right profiles differ by ${Math.round(asymmetry * 100)}% of the width`,
    });
  }
  const scores: Array<[string, number]> = [
    ["flat-sided", boxScore],
    ["round", roundScore],
    ["tapered", taperScore],
  ];
  scores.sort((a, b) => b[1] - a[1]);
  const [label, score] = scores[0];
  return { flags, score, label };
}

export function analyzeSilhouette(node: SceneNode, bins = 16): SilhouetteResult {
  if (!node.mesh || !node.mesh.indices.length) return { error: "meshwick_silhouette needs a mesh with faces" };
  const world = worldMesh(node);
  if (!world) return { error: "meshwick_silhouette needs a mesh with faces" };
  const points: Vec3[] = [];
  for (let i = 0; i < world.positions.length; i += 3) {
    points.push([world.positions[i], world.positions[i + 1], world.positions[i + 2]]);
  }
  const profiles: SilhouetteProfile[] = [];
  for (const angle of SILHOUETTE_ANGLES) {
    const profile = profileAt(points, angle, bins);
    if (profile) profiles.push(profile);
  }
  if (!profiles.length) return { error: "meshwick_silhouette needs a mesh with height relief" };
  const flags: SilhouetteFlag[] = [];
  let bestScore = 0;
  let bestLabel = "";
  for (const profile of profiles) {
    const analysis = analyseProfile(profile);
    flags.push(...analysis.flags);
    if (analysis.score > bestScore) {
      bestScore = analysis.score;
      bestLabel = analysis.label;
    }
  }
  const verdict =
    bestScore > 0.7 && bestLabel
      ? `reads as ${LABELS[bestLabel] ?? bestLabel} from ${profiles.find((profile) => profile.angle === 0)?.angle ?? 0}–90°`
      : "silhouette has a distinct profile";
  return {
    report: {
      id: node.id,
      name: node.name,
      vertices: Math.floor(node.mesh.positions.length / 3),
      triangles: Math.floor(node.mesh.indices.length / 3),
      angles: profiles,
      flags,
      primitiveScore: Math.round(bestScore * 100) / 100,
      verdict,
    },
  };
}
