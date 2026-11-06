export const SHADERS = [
  { id: "lit", label: "Lit", group: "Surface", mode: 0, transparent: false, raw: false, swatch: "#d2c1ab" },
  { id: "toon", label: "Toon", group: "Surface", mode: 1, transparent: false, raw: false, swatch: "#e07a3d" },
  { id: "rim", label: "Rim", group: "Surface", mode: 2, transparent: false, raw: false, swatch: "#f3ece2" },
  { id: "marble", label: "Marble", group: "Surface", mode: 3, transparent: false, raw: false, swatch: "#d9d3cb" },
  { id: "wood", label: "Wood grain", group: "Surface", mode: 4, transparent: false, raw: false, swatch: "#8d5a32" },
  { id: "brick", label: "Brick", group: "Surface", mode: 5, transparent: false, raw: false, swatch: "#8a4038" },
  { id: "checker", label: "Checker", group: "Surface", mode: 6, transparent: false, raw: false, swatch: "#ece7df" },
  { id: "camo", label: "Camo", group: "Surface", mode: 7, transparent: false, raw: false, swatch: "#5f6b45" },
  { id: "damaged", label: "Damaged", group: "Surface", mode: 8, transparent: false, raw: false, swatch: "#6e7278" },
  { id: "pixel", label: "Pixel", group: "Surface", mode: 9, transparent: false, raw: false, swatch: "#c4564a" },
  { id: "grid", label: "Grid", group: "Surface", mode: 10, transparent: false, raw: false, swatch: "#8eb4c9" },
  { id: "hex", label: "Hex", group: "Surface", mode: 11, transparent: false, raw: false, swatch: "#7ec8c3" },
  { id: "circuit", label: "Circuit", group: "Surface", mode: 12, transparent: false, raw: true, swatch: "#3ddc97" },
  { id: "gold", label: "Gold", group: "Light", mode: 13, transparent: false, raw: false, swatch: "#e0b15a" },
  { id: "iridescent", label: "Iridescent", group: "Light", mode: 14, transparent: false, raw: true, swatch: "#c9a0ff" },
  { id: "crystal", label: "Crystal", group: "Light", mode: 15, transparent: true, raw: true, swatch: "#b9e7ff" },
  { id: "glass", label: "Glass", group: "Light", mode: 16, transparent: true, raw: false, swatch: "#d5e4ee" },
  { id: "ghost", label: "Ghost", group: "Light", mode: 17, transparent: true, raw: true, swatch: "#c9d4ff" },
  { id: "xray", label: "X-ray", group: "Light", mode: 18, transparent: true, raw: true, swatch: "#7ecbff" },
  { id: "neon", label: "Neon", group: "Light", mode: 19, transparent: false, raw: true, swatch: "#ff4d8d" },
  { id: "vapor", label: "Vapor", group: "Light", mode: 20, transparent: true, raw: true, swatch: "#ff77c8" },
  { id: "hologram", label: "Hologram", group: "Energy", mode: 21, transparent: true, raw: true, swatch: "#49e0ff" },
  { id: "forcefield", label: "Forcefield", group: "Energy", mode: 22, transparent: true, raw: true, swatch: "#3d8bff" },
  { id: "scan", label: "Scan", group: "Energy", mode: 23, transparent: true, raw: true, swatch: "#7cffb2" },
  { id: "plasma", label: "Plasma", group: "Energy", mode: 24, transparent: true, raw: true, swatch: "#b388ff" },
  { id: "energy", label: "Energy", group: "Energy", mode: 25, transparent: true, raw: true, swatch: "#ffe14a" },
  { id: "pulse", label: "Pulse", group: "Energy", mode: 26, transparent: false, raw: true, swatch: "#ff5a36" },
  { id: "portal", label: "Portal", group: "Energy", mode: 27, transparent: true, raw: true, swatch: "#7a4dff" },
  { id: "glitch", label: "Glitch", group: "Energy", mode: 28, transparent: false, raw: true, swatch: "#ff3d81" },
  { id: "matrix", label: "Matrix", group: "Energy", mode: 29, transparent: false, raw: true, swatch: "#3dff7a" },
  { id: "radar", label: "Radar", group: "Energy", mode: 30, transparent: false, raw: true, swatch: "#39ff88" },
  { id: "rune", label: "Rune", group: "Energy", mode: 31, transparent: false, raw: true, swatch: "#e7c56a" },
  { id: "lava", label: "Lava", group: "Nature", mode: 32, transparent: false, raw: true, swatch: "#ff4a1a" },
  { id: "water", label: "Water", group: "Nature", mode: 33, transparent: true, raw: false, swatch: "#2f7dff" },
  { id: "ember", label: "Ember", group: "Nature", mode: 34, transparent: false, raw: true, swatch: "#ff7a2e" },
  { id: "frost", label: "Frost", group: "Nature", mode: 35, transparent: false, raw: false, swatch: "#d5f3ff" },
  { id: "moss", label: "Moss", group: "Nature", mode: 36, transparent: false, raw: false, swatch: "#5f8a45" },
  { id: "fire", label: "Fire", group: "Nature", mode: 37, transparent: true, raw: true, swatch: "#ff6a1a" },
  { id: "ice", label: "Ice", group: "Nature", mode: 38, transparent: true, raw: false, swatch: "#b7e0ff" },
  { id: "toxic", label: "Toxic", group: "Nature", mode: 39, transparent: false, raw: true, swatch: "#b6ff3a" },
  { id: "dissolve", label: "Dissolve", group: "Nature", mode: 40, transparent: true, raw: false, swatch: "#c4783a" },
] as const;

export type ShaderId = (typeof SHADERS)[number]["id"];
export type ShaderMeta = (typeof SHADERS)[number];

const BY_ID = new Map<string, ShaderMeta>(SHADERS.map((shader) => [shader.id, shader]));

export function isShader(value: string): value is ShaderId {
  return BY_ID.has(value);
}

export function shaderMeta(id: string): ShaderMeta {
  return BY_ID.get(id) ?? SHADERS[0];
}

export const SHADER_GROUPS = ["Surface", "Light", "Energy", "Nature"] as const;
