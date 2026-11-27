import { create } from "zustand";
import { fitCamera, frameNode, frameNodes, sameCamera } from "./camera";
import { defaultScene, normalizeLods, normalizeRigs, sanitizeCamera, type CameraDoc, type MaterialSpec, type SceneDoc, type SceneLod, type SceneNode, type Vec3 } from "./types";

export type Gizmo = "translate" | "rotate" | "scale";
export type ViewKind = "iso" | "front" | "top" | "focus";
export type ViewMode = "studio" | "clay" | "normals" | "uv" | "wireframe";
export type NodeTransform = { id: string; position: Vec3; rotation: Vec3; scale: Vec3 };
export type WeightPaintMode = "add" | "subtract";
export type WeightPreview = {
  rigId: string;
  boneId: string;
  /** Whether the viewport brush is active for this rig. */
  paint: boolean;
  radius: number;
  strength: number;
  mode: WeightPaintMode;
};

type MeshwickState = {
  scene: SceneDoc;
  past: SceneDoc[];
  future: SceneDoc[];
  selectedId: string | null;
  selectedIds: string[];
  tool: Gizmo;
  snap: boolean;
  pivotPick: boolean;
  wire: boolean;
  axes: boolean;
  viewMode: ViewMode;
  brush: Partial<MaterialSpec>;
  view: { kind: ViewKind; n: number };
  playhead: number;
  playing: boolean;
  weightPreview: WeightPreview | null;
  commit: (scene: SceneDoc, selectedId?: string | null) => void;
  replaceSilent: (scene: SceneDoc) => void;
  pushPast: (scene: SceneDoc) => void;
  undo: () => void;
  redo: () => void;
  select: (id: string | null, additive?: boolean) => void;
  selectMany: (ids: string[]) => void;
  setTool: (tool: Gizmo) => void;
  setSnap: (snap: boolean) => void;
  setPivotPick: (pivotPick: boolean) => void;
  setWire: (wire: boolean) => void;
  setAxes: (axes: boolean) => void;
  setViewMode: (mode: ViewMode) => void;
  setWeightPreview: (preview: WeightPreview | null) => void;
  setBrush: (brush: Partial<MaterialSpec>) => void;
  patchLod: (id: string, fn: (lod: SceneLod) => SceneLod, record: boolean) => void;
  setPlayhead: (time: number) => void;
  setPlaying: (playing: boolean) => void;
  advancePlayhead: (delta: number) => void;
  setCamera: (camera: CameraDoc) => void;
  zoomBy: (factor: number) => void;
  frame: (kind: ViewKind) => void;
  patchNode: (id: string, fn: (node: SceneNode) => SceneNode, record: boolean) => void;
  patchNodes: (updates: NodeTransform[], record: boolean) => void;
};

export const useMeshwick = create<MeshwickState>((set) => ({
  scene: defaultScene(),
  past: [],
  future: [],
  selectedId: null,
  selectedIds: [],
  tool: "translate",
  snap: false,
  pivotPick: false,
  wire: false,
  axes: true,
  viewMode: "studio",
  brush: {},
  view: { kind: "iso", n: 0 },
  playhead: 0,
  playing: false,
  weightPreview: null,
  commit: (scene, selectedId) =>
    set((state) => {
      const live = new Set(scene.nodes.map((node) => node.id));
      const tracks = scene.animation.tracks.filter((track) => live.has(track.nodeId));
      const animation = tracks.length === scene.animation.tracks.length ? scene.animation : { ...scene.animation, tracks };
      const lods = normalizeLods(scene.lods, live);
      const rigs = normalizeRigs(scene.rigs, live);
      const next = { ...scene, animation, lods, rigs };
      const past = [...state.past, state.scene].slice(-40);
      if (selectedId === null) return { past, future: [], scene: next, selectedId: null, selectedIds: [], pivotPick: false };
      if (selectedId !== undefined) {
        const hasSelected = live.has(selectedId);
        return { past, future: [], scene: next, selectedId: hasSelected ? selectedId : null, selectedIds: hasSelected ? [selectedId] : [] };
      }
      const selectedIds = state.selectedIds.filter((id) => live.has(id));
      const primary = state.selectedId && live.has(state.selectedId) ? state.selectedId : selectedIds.at(-1) ?? null;
      return { past, future: [], scene: next, selectedId: primary, selectedIds };
    }),
  replaceSilent: (scene) => set({ scene, weightPreview: null }),
  pushPast: (scene) => set((state) => ({ past: [...state.past, scene].slice(-40), future: [] })),
  undo: () =>
    set((state) => {
      const prev = state.past.at(-1);
      if (!prev) return state;
      const live = new Set(prev.nodes.map((node) => node.id));
      const selectedIds = state.selectedIds.filter((id) => live.has(id));
      return {
        scene: prev,
        past: state.past.slice(0, -1),
        future: [state.scene, ...state.future].slice(0, 40),
        selectedId: state.selectedId && live.has(state.selectedId) ? state.selectedId : selectedIds.at(-1) ?? null,
        selectedIds,
      };
    }),
  redo: () =>
    set((state) => {
      const next = state.future[0];
      if (!next) return state;
      const live = new Set(next.nodes.map((node) => node.id));
      const selectedIds = state.selectedIds.filter((id) => live.has(id));
      return {
        scene: next,
        future: state.future.slice(1),
        past: [...state.past, state.scene].slice(-40),
        selectedId: state.selectedId && live.has(state.selectedId) ? state.selectedId : selectedIds.at(-1) ?? null,
        selectedIds,
      };
    }),
  select: (id, additive = false) =>
    set((state) => {
      if (!id) return { selectedId: null, selectedIds: [], pivotPick: false };
      if (!additive) return { selectedId: id, selectedIds: [id], pivotPick: false };
      if (state.selectedIds.includes(id)) {
        const selectedIds = state.selectedIds.filter((item) => item !== id);
        return {
          selectedIds,
          selectedId: state.selectedId === id ? selectedIds.at(-1) ?? null : state.selectedId,
          pivotPick: false,
        };
      }
      return { selectedIds: [...state.selectedIds, id], selectedId: id, pivotPick: false };
    }),
  selectMany: (ids) =>
    set(() => {
      const selectedIds = [...new Set(ids)];
      return { selectedIds, selectedId: selectedIds.at(-1) ?? null, pivotPick: false };
    }),
  setTool: (tool) => set({ tool }),
  setSnap: (snap) => set({ snap }),
  setPivotPick: (pivotPick) => set({ pivotPick }),
  setWire: (wire) => set({ wire }),
  setAxes: (axes) => set({ axes }),
  setViewMode: (viewMode) => set({ viewMode }),
  setWeightPreview: (weightPreview) => set({ weightPreview }),
  setBrush: (brush) => set({ brush }),
  patchLod: (id, fn, record) =>
    set((state) => {
      const scene = { ...state.scene, lods: state.scene.lods.map((lod) => (lod.id === id ? fn(lod) : lod)) };
      if (!record) return { scene };
      return { scene, past: [...state.past, state.scene].slice(-40), future: [] };
    }),
  setPlayhead: (time) =>
    set((state) => ({ playhead: Math.max(0, Math.min(state.scene.animation.duration, time)) })),
  setPlaying: (playing) => set({ playing }),
  advancePlayhead: (delta) =>
    set((state) => {
      if (!state.playing) return state;
      const duration = Math.max(0.1, state.scene.animation.duration);
      const next = state.playhead + Math.max(0, delta);
      return { playhead: next >= duration ? next % duration : next };
    }),
  setCamera: (camera) =>
    set((state) => {
      const next = sanitizeCamera(camera);
      if (sameCamera(state.scene.camera, next)) return state;
      return { scene: { ...state.scene, camera: next } };
    }),
  zoomBy: (factor) =>
    set((state) => ({
      scene: {
        ...state.scene,
        camera: sanitizeCamera({ ...state.scene.camera, distance: state.scene.camera.distance * factor }),
      },
    })),
  frame: (kind) =>
    set((state) => {
      const current = state.scene.camera;
      const camera =
        kind === "front"
          ? fitCamera(state.scene, 0, 10)
          : kind === "top"
            ? fitCamera(state.scene, current.yaw, 86)
            : kind === "focus"
              ? state.selectedIds.length > 1
                ? frameNodes(state.scene, state.selectedIds)
                : state.selectedId
                  ? frameNode(state.scene, state.selectedId)
                  : fitCamera(state.scene)
              : fitCamera(state.scene, 42, 28);
      return { scene: { ...state.scene, camera }, view: { kind, n: state.view.n + 1 } };
    }),
  patchNode: (id, fn, record) =>
    set((state) => {
      const scene = { ...state.scene, nodes: state.scene.nodes.map((node) => (node.id === id ? fn(node) : node)) };
      if (!record) return { scene };
      return { scene, past: [...state.past, state.scene].slice(-40), future: [] };
    }),
  patchNodes: (updates, record) =>
    set((state) => {
      const byId = new Map(updates.map((update) => [update.id, update]));
      const scene = {
        ...state.scene,
        nodes: state.scene.nodes.map((node) => {
          const update = byId.get(node.id);
          return update ? { ...node, position: update.position, rotation: update.rotation, scale: update.scale } : node;
        }),
      };
      if (!record) return { scene };
      return { scene, past: [...state.past, state.scene].slice(-40), future: [] };
    }),
}));

export function selectedNode(scene: SceneDoc, id: string | null): SceneNode | null {
  if (!id) return null;
  return scene.nodes.find((node) => node.id === id) ?? null;
}

export function patchVec(current: Vec3, axis: 0 | 1 | 2, value: number): Vec3 {
  const next: Vec3 = [...current];
  next[axis] = value;
  return next;
}
