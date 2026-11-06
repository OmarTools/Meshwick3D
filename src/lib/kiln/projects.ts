import type { SceneDoc } from "./types";

export type ProjectSummary = {
  id: string;
  name: string;
  nodes: number;
  environment: string;
  updatedAt: string;
};

export type StoredProject = ProjectSummary & { scene: SceneDoc };
