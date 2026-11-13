import type { MaterialSpec } from "./types";

export type Role = "body" | "dark" | "accent" | "metal" | "flame";

function rgb(hex: string): [number, number, number] {
  const h = hex.replace("#", "");
  const n = Number.parseInt(h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function toHex(r: number, g: number, b: number): string {
  const c = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0");
  return `#${c(r)}${c(g)}${c(b)}`;
}

export function shade(hex: string, factor: number): string {
  const [r, g, b] = rgb(hex);
  return toHex(r * factor, g * factor, b * factor);
}

export function mixHex(a: string, b: string, t: number): string {
  const A = rgb(a);
  const B = rgb(b);
  return toHex(A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t, A[2] + (B[2] - A[2]) * t);
}

export function autoAccent(hex: string): string {
  const [r, g, b] = rgb(hex).map((v) => v / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  const d = max - min;
  if (d > 0) {
    s = d / (1 - Math.abs(2 * l - 1));
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return hslToHex((h + 26) % 360, Math.min(1, s), Math.min(0.7, l + 0.06));
}

function hslToHex(h: number, s: number, l: number): string {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const hp = h / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  let r = 0;
  let g = 0;
  let b = 0;
  if (hp < 1) [r, g, b] = [c, x, 0];
  else if (hp < 2) [r, g, b] = [x, c, 0];
  else if (hp < 3) [r, g, b] = [0, c, x];
  else if (hp < 4) [r, g, b] = [0, x, c];
  else if (hp < 5) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  const m = l - c / 2;
  return toHex((r + m) * 255, (g + m) * 255, (b + m) * 255);
}

export type RoleStyle = {
  color: string;
  metalness: number;
  roughness: number;
  emissive: string;
  emissiveIntensity: number;
  texture: MaterialSpec["texture"];
};

export function roleStyle(role: Role, spec: MaterialSpec): RoleStyle {
  switch (role) {
    case "dark":
      return {
        color: shade(spec.color, 0.52),
        metalness: spec.metalness,
        roughness: Math.min(1, spec.roughness + 0.08),
        emissive: "#000000",
        emissiveIntensity: 0,
        texture: spec.texture,
      };
    case "accent":
      return {
        color: spec.accent || autoAccent(spec.color),
        metalness: Math.min(spec.metalness, 0.25),
        roughness: 0.62,
        emissive: "#000000",
        emissiveIntensity: 0,
        texture: spec.texture,
      };
    case "metal":
      return {
        color: mixHex(spec.color, "#c8c6c0", 0.4),
        metalness: 0.86,
        roughness: 0.28,
        emissive: "#000000",
        emissiveIntensity: 0,
        texture: "none",
      };
    case "flame":
      return {
        color: "#ffd7b0",
        metalness: 0,
        roughness: 0.42,
        emissive: spec.emissive !== "#000000" ? spec.emissive : "#ff6a1a",
        emissiveIntensity: Math.max(1.7, spec.emissiveIntensity),
        texture: "none",
      };
    default:
      return {
        color: spec.color,
        metalness: spec.metalness,
        roughness: spec.roughness,
        emissive: spec.emissive,
        emissiveIntensity: spec.emissiveIntensity,
        texture: spec.texture,
      };
  }
}
