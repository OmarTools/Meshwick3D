import type { EnvironmentId } from "./types";

export const COPPER = "#e07a3d";

export type EnvLook = {
  bg: string;
  fog: string;
  ground: string;
  ambient: number;
  key: number;
  keyColor: string;
  hemiSky: string;
  hemiGround: string;
  fill: string;
  cell: string;
  section: string;
};

export const ENV_LOOK: Record<EnvironmentId, EnvLook> = {
  studio: {
    bg: "#16130f",
    fog: "#16130f",
    ground: "#2a241c",
    ambient: 0.42,
    key: 2.5,
    keyColor: "#fff0dc",
    hemiSky: "#fff4e8",
    hemiGround: "#3a2e24",
    fill: "#9eb0c4",
    cell: "#3a342c",
    section: "#6d5e50",
  },
  dusk: {
    bg: "#1a120e",
    fog: "#1a120e",
    ground: "#2a1e16",
    ambient: 0.28,
    key: 1.9,
    keyColor: "#ffb07a",
    hemiSky: "#ffc39a",
    hemiGround: "#2a1a14",
    fill: "#6d7ea6",
    cell: "#3a2c24",
    section: "#6e5344",
  },
  noon: {
    bg: "#d5dee6",
    fog: "#d5dee6",
    ground: "#c9bfae",
    ambient: 0.55,
    key: 2.7,
    keyColor: "#fffaf3",
    hemiSky: "#ffffff",
    hemiGround: "#b7ab9a",
    fill: "#d5e0ea",
    cell: "#8d8478",
    section: "#5e574e",
  },
  night: {
    bg: "#0c0e12",
    fog: "#0c0e12",
    ground: "#14161b",
    ambient: 0.18,
    key: 0.75,
    keyColor: "#c9d4ff",
    hemiSky: "#1c2740",
    hemiGround: "#0a0c10",
    fill: "#243044",
    cell: "#2a3140",
    section: "#465068",
  },
};
