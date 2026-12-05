import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import {
  Box,
  Check,
  Copy,
  Crosshair,
  Download,
  Eye,
  EyeOff,
  Focus,
  Layers,
  Moon,
  Move,
  Palette,
  Pause,
  Play,
  RefreshCw,
  Save,
  Redo2,
  RotateCw,
  Sun,
  Trash2,
  Undo2,
  Upload,
  Sparkles,
  Scaling,
  ZoomIn,
  ZoomOut,
  Camera,
} from "lucide-react";
import { ANIMATION_LABELS, addKeyframe, removeTrack } from "@/lib/meshwick/animation";
import { drawTexture } from "@/lib/meshwick/draw-texture";
import { ASSET_BYTES_LIMIT, ASSET_LIMIT, assetFromScene, assetLibraryBytes, instantiateAsset, type PrefabAsset } from "@/lib/meshwick/assets";
import { useAssetLibrary } from "@/lib/meshwick/asset-store";
import { localBox } from "@/lib/meshwick/bounds";
import { applyBooleanTool, applyTool } from "@/lib/meshwick/ops";
import { IMAGE_PRESET_SPECS } from "@/lib/meshwick/image-presets";
import { decodeScenePermalink, encodeScenePermalink, PERMALINK_PREFIX } from "@/lib/meshwick/permalink";
import { planAsset } from "@/lib/meshwick/plan-asset";
import { localPlan, normalizeModelPlan } from "@/lib/meshwick/planner";
import { withPivot } from "@/lib/meshwick/pivot";
import { baseProfile } from "@/lib/meshwick/profiles";
import { buildTextureLab, type TextureLabResult } from "@/lib/meshwick/texture-lab";
import { canRigNode, createDefaultRig, resetRigPose, sampleRigPose, updateRigPose } from "@/lib/meshwick/rigging";
import { applyPosePreset, createTemplateRig, POSE_PRESETS, RIG_TEMPLATES, type PosePreset, type RigTemplate } from "@/lib/meshwick/rig-templates";
import type { ActivityView } from "@/lib/meshwick/activity";
import { SHADER_GROUPS, SHADERS, type ShaderId } from "@/lib/meshwick/shaders";
import type { ProjectSummary } from "@/lib/meshwick/projects";
import { describeScene, estimateTris, material, MAX_IMAGE_SOURCE, MAX_LOD_LEVELS, MAX_RIG_BONES, MAX_RIGS, mergeMaterial, PROFILE_BEVEL_MAX, PROFILE_DEPTH_MAX, PROFILE_DEPTH_MIN, PROFILE_HOLES_MAX, PROFILE_POINTS_MAX, PROFILE_POINTS_MIN, PROFILE_SEGMENTS_MAX, PROFILE_SEGMENTS_MIN, PROFILE_SPAN, sanitizeScene, NODE_CAP, SHADING_MODES, type AnimationProperty, type ShadingMode, type CameraDoc, type EnvironmentId, type KitId, type MaterialSpec, type Primitive, type ProfilePoint, type RecipeId, type SceneDoc, type SceneLod, type SceneNode, type SceneProfile, type SceneRig, type TextureKind, type ToolCall, type Vec3 } from "@/lib/meshwick/types";
import { deepestGroupForNodes, findLodForNode, groupNodeIds, nodeGroup, type SceneGroup } from "@/lib/meshwick/types";
import { IMAGE_MODES, type ImageMode } from "@/lib/meshwick/image-mesh";
import { defaultParams, EXTRUDES, KITS, LATHES, PRIMITIVE_MAX, PRIMITIVE_MIN, PRIMITIVE_PARAM_KEYS, PRIMITIVES, TEXTURES } from "@/lib/meshwick/types";
import { isLowpoly, lowpolyMesh, LOWPOLY, type LowpolyId } from "@/lib/meshwick/lowpoly";
import { projectUvs, UV_MODES, type UvAxis, type UvMode } from "@/lib/meshwick/uv";
import { patchVec, selectedNode, useMeshwick, type Gizmo, type ViewMode, type WeightPreview } from "@/lib/meshwick/store";
import { bakeNodeTexture } from "./bake-texture";
import { grabJpeg, grabThumbnail, setCaptureSession, viewportCanvas, watchShots } from "./capture";
import { exportGlb, exportJson, exportObj, exportStl, slugName } from "./export-scene";
import { useAssetLibrarySync } from "./use-asset-sync";

type Panel = "library" | "tree" | "inspect" | "agent";

const VIEW_MODES: { id: ViewMode; label: string; hint: string }[] = [
  { id: "studio", label: "Studio", hint: "Shaded materials and shaders" },
  { id: "clay", label: "Clay", hint: "Neutral matte surface for silhouette checks" },
  { id: "normals", label: "Normals", hint: "World-space normals, useful for shading bugs" },
  { id: "uv", label: "UV checker", hint: "Checker map that exposes stretching and seams" },
  { id: "wireframe", label: "Wireframe", hint: "Every triangle edge, including rigged meshes" },
];

const PRIMITIVE_PARAM_LABELS: Record<string, string> = {
  width: "Width",
  height: "Height",
  depth: "Depth",
  radius: "Radius",
  radiusTop: "Top radius",
  radiusBottom: "Base radius",
  inner: "Inner radius",
  tube: "Tube radius",
  length: "Length",
};

const LAYOUTS: { id: RecipeId; label: string }[] = [
  { id: "desert_camp", label: "Desert camp" },
  { id: "temple_gate", label: "Temple gate" },
  { id: "reliquary", label: "Reliquary" },
  { id: "potion_shelf", label: "Potion shelf" },
  { id: "dockyard", label: "Dockyard" },
  { id: "shrine", label: "Night shrine" },
  { id: "armory", label: "Armory" },
  { id: "watchtower", label: "Watchtower" },
];

const BRUSHES: { label: string; texture: TextureKind; mat: Partial<MaterialSpec> }[] = [
  { label: "Oak", texture: "planks", mat: { color: "#a56b3c", texture: "planks", roughness: 0.76, metalness: 0.04 } },
  { label: "Stone", texture: "stone", mat: { color: "#8d887f", texture: "stone", roughness: 0.9, metalness: 0.02 } },
  { label: "Copper", texture: "metal", mat: { color: "#c56a3a", texture: "metal", metalness: 0.72, roughness: 0.32 } },
  { label: "Iron", texture: "metal", mat: { color: "#6e7278", texture: "metal", metalness: 0.84, roughness: 0.3 } },
  { label: "Clay", texture: "clay", mat: { color: "#b46545", texture: "clay", roughness: 0.62, metalness: 0.02 } },
  { label: "Cloth", texture: "cloth", mat: { color: "#c46a45", texture: "cloth", roughness: 0.9, metalness: 0 } },
  { label: "Moss", texture: "moss", mat: { color: "#5f7a45", texture: "moss", roughness: 0.92, metalness: 0 } },
  { label: "Sand", texture: "sand", mat: { color: "#e0c48a", texture: "sand", roughness: 0.95, metalness: 0 } },
];

/** The session id is the only secret guarding a live session, so it comes from the CSPRNG, not Math.random. */
function newSessionId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return `meshwick_${Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

function stripImage(data: unknown) {
  if (!data || typeof data !== "object") return data;
  const clone = structuredClone(data) as { result?: { content?: Array<{ type?: string; data?: string }> } };
  const content = clone.result?.content;
  if (Array.isArray(content)) {
    for (const item of content) {
      if (item?.type === "image" && typeof item.data === "string") item.data = `[jpeg ${item.data.length} chars]`;
    }
  }
  return clone;
}

async function fetchProjects(): Promise<ProjectSummary[]> {
  const response = await fetch("/api/projects");
  if (!response.ok) throw new Error("project list failed");
  const data = (await response.json()) as { projects?: ProjectSummary[] };
  return Array.isArray(data.projects) ? data.projects : [];
}

function GroupRows({
  groups,
  parentId,
  depth,
  selectedIds,
}: {
  groups: readonly SceneGroup[];
  parentId?: string;
  depth: number;
  selectedIds: readonly string[];
}) {
  const rows = parentId
    ? groups.filter((group) => group.parentId === parentId)
    : groups.filter((group) => !group.parentId || !groups.some((parent) => parent.id === group.parentId));
  if (!rows.length) return null;
  return (
    <>
      {rows.map((group) => {
        const memberIds = groupNodeIds(groups, group.id);
        const allSelected = memberIds.length > 0 && memberIds.every((id) => selectedIds.includes(id));
        return (
          <div key={group.id}>
            <div className={allSelected ? "row is-on" : "row"}>
              <button
                type="button"
                className="row-main"
                title={`Select ${group.name}: ${memberIds.length} mesh${memberIds.length === 1 ? "" : "es"}`}
                onClick={() => useMeshwick.getState().selectMany(memberIds)}
              >
                <Layers />
                <span style={{ paddingLeft: depth * 14 }}>{group.name}</span>
                <em>{memberIds.length}</em>
              </button>
            </div>
            <GroupRows groups={groups} parentId={group.id} depth={depth + 1} selectedIds={selectedIds} />
          </div>
        );
      })}
    </>
  );
}

function TexThumb({ kind }: { kind: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    drawTexture(kind === "none" ? "solid" : kind, ctx, 64, 64);
  }, [kind]);
  return <canvas ref={ref} width={64} height={64} className="thumb" />;
}

export function Studio() {
  const scene = useMeshwick((state) => state.scene);
  const selectedId = useMeshwick((state) => state.selectedId);
  const selectedIds = useMeshwick((state) => state.selectedIds);
  const tool = useMeshwick((state) => state.tool);
  const snap = useMeshwick((state) => state.snap);
  const wire = useMeshwick((state) => state.wire);
  const axes = useMeshwick((state) => state.axes);
  const viewMode = useMeshwick((state) => state.viewMode);
  const past = useMeshwick((state) => state.past.length);
  const future = useMeshwick((state) => state.future.length);
  const brush = useMeshwick((state) => state.brush);
  const pivotPick = useMeshwick((state) => state.pivotPick);
  const assets = useAssetLibrary((state) => state.assets);
  const [mounted, setMounted] = useState(false);
  const [wide, setWide] = useState(true);
  const [panel, setPanel] = useState<Panel>("library");
  const [prompt, setPrompt] = useState("A dusk watch with a tower, a lantern, and two crates");
  const [replace, setReplace] = useState(true);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("Shelf adds are instant. Forge runs your configured model, layouts run locally.");
  const [wireText, setWireText] = useState("The wire log fills after a forge or a raw call.");
  const [activity, setActivity] = useState<ActivityView[]>([]);
  const [copied, setCopied] = useState(false);
  const [shotUrl, setShotUrl] = useState("");
  const [sub, setSub] = useState<"brief" | "wire">("brief");
  const [imageMode, setImageMode] = useState<ImageMode>("relief");
  const [imageSmoothing, setImageSmoothing] = useState(4);
  const [imageBevel, setImageBevel] = useState(0.35);
  const [imageInflate, setImageInflate] = useState(1.25);
  const [imageSeam, setImageSeam] = useState(0);
  const [imageWeld, setImageWeld] = useState(0);
  const [imageDecimate, setImageDecimate] = useState(0.35);
  const [imagePalette, setImagePalette] = useState("");
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [projectName, setProjectName] = useState("");
  const [assetName, setAssetName] = useState("");
  const [projectId, setProjectId] = useState<string | null>(null);
  const [projectBusy, setProjectBusy] = useState(false);
  const sid = useRef("meshwick_local");
  const pushed = useRef("");
  const rev = useRef<number | null>(null);
  const activityRev = useRef<number | null>(null);
  const autoSaveTimer = useRef<number | null>(null);
  const autoSaved = useRef("");
  const fileRef = useRef<HTMLInputElement>(null);
  const modelRef = useRef<HTMLInputElement>(null);
  useAssetLibrarySync(sid, setStatus);
  const selected = selectedNode(scene, selectedId);
  const poseRig = scene.rigs.find((rig) => selectedIds.includes(rig.nodeId));
  const tris = scene.nodes.reduce((sum, node) => sum + estimateTris(node), 0);
  const visibleProjects = projects.filter((project) => project.id !== "autosave" || project.nodes > 0);
  const exportLabel = selectedIds.length === 1 ? selected?.name || scene.name : selectedIds.length > 1 ? `${scene.name} selection` : scene.name;

  useEffect(() => {
    const media = window.matchMedia("(min-width: 961px)");
    const apply = () => setWide(media.matches);
    apply();
    media.addEventListener("change", apply);
    const existing = sessionStorage.getItem("meshwick.sid");
    const id = existing && /^[a-zA-Z0-9_-]{8,64}$/.test(existing) ? existing : newSessionId();
    sessionStorage.setItem("meshwick.sid", id);
    sid.current = id;
    setCaptureSession(id);
    const unwatch = watchShots(setShotUrl);
    void fetchProjects().then(setProjects).catch(() => setProjects([]));
    let ready = false;
    const unsub = useMeshwick.subscribe((state, prev) => {
      if (!ready) return;
      if (state.scene !== prev.scene) {
        try {
          localStorage.setItem("meshwick.scene.v1", JSON.stringify(state.scene));
        } catch {
          // Embedded imports can exceed the browser quota; the server autosave still has them.
        }
        if (autoSaveTimer.current) window.clearTimeout(autoSaveTimer.current);
        autoSaveTimer.current = window.setTimeout(() => {
          const sceneNow = useMeshwick.getState().scene;
          if (!sceneNow.nodes.length && !sceneNow.lights.length) {
            if (!autoSaved.current) return;
            autoSaved.current = "";
            void fetch("/api/projects?id=autosave", { method: "DELETE" })
              .then((response) => {
                if (response.ok) void fetchProjects().then(setProjects).catch(() => {});
              })
              .catch(() => {});
            return;
          }
          const text = JSON.stringify(sceneNow);
          if (text === autoSaved.current) return;
          autoSaved.current = text;
          void fetch("/api/projects", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ id: "autosave", name: sceneNow.name, scene: sceneNow }),
          })
            .then((response) => {
              if (response.ok) void fetchProjects().then(setProjects).catch(() => {});
            })
            .catch(() => {});
        }, 2500);
      }
    });
    const restoreAutosave = () => {
      let restored = false;
      try {
        const raw = localStorage.getItem("meshwick.scene.v1") ?? localStorage.getItem("kiln.scene.v1");
        if (raw) {
          const loaded = sanitizeScene(JSON.parse(raw));
          if (loaded.nodes.length) {
            useMeshwick.getState().replaceSilent(loaded);
            restored = true;
          }
        }
      } catch {
        /* keep the empty floor */
      }
      if (restored) return;
      void fetch("/api/projects?id=autosave")
        .then(async (response) => (response.ok ? response.json() : null))
        .then((data) => {
          const stored = data?.project?.scene;
          if (!stored || useMeshwick.getState().scene.nodes.length > 0) return;
          const loaded = sanitizeScene(stored);
          if (loaded.nodes.length) {
            useMeshwick.getState().replaceSilent(loaded);
            autoSaved.current = JSON.stringify(loaded);
            setStatus("Restored the server autosave.");
          }
        })
        .catch(() => {});
    };
    // A scene link is an explicit instruction from whoever shared it, so it opens
    // instead of the autosave; a damaged link falls back to the autosave rather
    // than leaving the stage empty.
    const linkHash = window.location.hash;
    if (linkHash.startsWith(PERMALINK_PREFIX)) {
      void decodeScenePermalink(linkHash)
        .then((opened) => {
          if (opened.ok) {
            useMeshwick.getState().replaceSilent(opened.scene);
            setStatus(`Loaded \u201c${opened.scene.name}\u201d from the link. Autosave still tracks your edits.`);
            return;
          }
          setStatus(`Scene link not opened: ${opened.error}. Restoring the autosave instead.`);
          restoreAutosave();
        })
        .catch(() => restoreAutosave());
    } else {
      restoreAutosave();
    }
    ready = true;
    setMounted(true);
    let pulling = false;
    // The scene is immutable, so an unchanged reference means unchanged text. Skip re-serialising
    // a multi-megabyte scene on every tick when nothing happened.
    let serializedFor: SceneDoc | null = null;
    let serializedText = "";
    const timer = window.setInterval(() => {
      if (pulling || document.hidden) return;
      pulling = true;
      void (async () => {
        try {
          const live = useMeshwick.getState().scene;
          if (live !== serializedFor) {
            serializedText = JSON.stringify(live);
            serializedFor = live;
          }
          const serialized = serializedText;
          const outgoing = serialized !== pushed.current ? live : null;
          const params: Record<string, unknown> = { rev: rev.current };
          if (activityRev.current !== null) params.activityRev = activityRev.current;
          if (outgoing) params.scene = outgoing;
          const response = await fetch("/api/mcp", {
            method: "POST",
            headers: { "content-type": "application/json", accept: "application/json", "mcp-session-id": id },
            body: JSON.stringify({ jsonrpc: "2.0", id: Date.now(), method: "meshwick/pull", params }),
          });
          const data = await response.json();
          const payload = data?.result as {
            step?: string | null;
            token?: string;
            camera?: CameraDoc;
            rev?: number;
            activityRev?: number;
            activity?: ActivityView[];
            scene?: unknown;
          };
          if (typeof payload?.rev === "number") rev.current = payload.rev;
          if (typeof payload?.activityRev === "number") activityRev.current = payload.activityRev;
          if (Array.isArray(payload?.activity)) setActivity(payload.activity);
          if (payload?.scene) {
            const adopted = sanitizeScene(payload.scene);
            const next = JSON.stringify(adopted);
            pushed.current = next;
            if (next !== JSON.stringify(useMeshwick.getState().scene)) {
              useMeshwick.getState().commit(adopted, null);
              setStatus("Live edit from a connected agent");
            }
          } else if (outgoing && typeof payload?.rev === "number") {
            pushed.current = serialized;
          }
          if (payload?.camera) useMeshwick.getState().setCamera(payload.camera);
          if (!payload?.step || !payload.camera || !payload.token) return;
          await new Promise((resolve) => window.setTimeout(resolve, 520));
          const canvas = document.querySelector("canvas");
          if (!(canvas instanceof HTMLCanvasElement)) return;
          const shot = grabJpeg(canvas);
          if (!shot) return;
          await fetch("/api/mcp", {
            method: "POST",
            headers: { "content-type": "application/json", accept: "application/json", "mcp-session-id": id },
            body: JSON.stringify({
              jsonrpc: "2.0",
              method: "notifications/meshwick_reel",
              params: { token: payload.token, step: payload.step, image: shot.data, width: shot.width, height: shot.height },
            }),
          });
        } catch {
          /* the next tick retries */
        } finally {
          pulling = false;
        }
      })();
    }, 700);
    return () => {
      media.removeEventListener("change", apply);
      unsub();
      unwatch();
      window.clearInterval(timer);
      if (autoSaveTimer.current) window.clearTimeout(autoSaveTimer.current);
    };
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable)) return;
      if (event.key === "Delete" || event.key === "Backspace") {
        const ids = useMeshwick.getState().selectedIds;
        if (!ids.length) return;
        event.preventDefault();
        const result = applyTool(useMeshwick.getState().scene, "meshwick_delete", { ids });
        useMeshwick.getState().commit(result.scene, null);
      } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "g") {
        event.preventDefault();
        const state = useMeshwick.getState();
        if (event.shiftKey) {
          const group = deepestGroupForNodes(state.scene.groups, state.selectedIds);
          if (group && groupNodeIds(state.scene.groups, group.id).length === state.selectedIds.length) {
            const result = applyTool(state.scene, "meshwick_ungroup", { id: group.id });
            state.commit(result.scene);
            setStatus(result.note);
          } else {
            setStatus("Select the whole group to ungroup it.");
          }
        } else if (state.selectedIds.length > 1) {
          const result = applyTool(state.scene, "meshwick_group", { ids: state.selectedIds, name: "Assembly" });
          state.commit(result.scene);
          setStatus(result.note);
        }
      } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "z") {
        event.preventDefault();
        if (event.shiftKey) useMeshwick.getState().redo();
        else useMeshwick.getState().undo();
      } else if (event.key === "Escape") {
        if (useMeshwick.getState().pivotPick) useMeshwick.getState().setPivotPick(false);
        else useMeshwick.getState().select(null);
      } else if (event.key.toLowerCase() === "p") {
        const state = useMeshwick.getState();
        if (state.selectedIds.length === 1) state.setPivotPick(!state.pivotPick);
      } else if (event.key === "1") useMeshwick.getState().setTool("translate");
      else if (event.key === "2") useMeshwick.getState().setTool("rotate");
      else if (event.key === "3") useMeshwick.getState().setTool("scale");
      else if (event.key.toLowerCase() === "f") useMeshwick.getState().frame("focus");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  async function execute(calls: ToolCall[], options: { replace?: boolean; name?: string; environment?: EnvironmentId; select?: "last" | "none" }) {
    const current = useMeshwick.getState().scene;
    const operations = [
      ...(options.environment ? [{ tool: "meshwick_set_environment", arguments: { environment: options.environment } }] : []),
      ...calls,
    ];
    const payload = {
      jsonrpc: "2.0",
      id: Date.now(),
      method: "tools/call",
      params: {
        name: "meshwick_compose",
        arguments: { scene: current, replace: Boolean(options.replace), name: options.name, operations },
      },
    };
    try {
      const response = await fetch("/api/mcp", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json", "mcp-session-id": sid.current },
        body: JSON.stringify(payload),
      });
      const data = await response.json();
      const next = data?.result?.structuredContent?.scene;
      const image = Array.isArray(data?.result?.content) ? data.result.content.find((item: { type?: string }) => item?.type === "image") : null;
      if (image?.data) setShotUrl(`data:${image.mimeType || "image/jpeg"};base64,${image.data}`);
      if (!next) throw new Error(data?.error?.message || "MCP returned no scene");
      const clean = sanitizeScene(next);
      const last = clean.nodes.at(-1)?.id ?? null;
      useMeshwick.getState().commit(clean, options.select === "last" ? last : null);
      setWireText(JSON.stringify(stripImage(data), null, 2));
      setStatus(String(data.result.structuredContent.summary || "Scene updated"));
    } catch (error) {
      const local = applyTool(current, "meshwick_compose", {
        operations,
        name: options.name,
        replace: Boolean(options.replace),
      });
      const last = local.scene.nodes.at(-1)?.id ?? null;
      useMeshwick.getState().commit(local.scene, options.select === "last" ? last : null);
      setStatus(`Applied on the local engine (${error instanceof Error ? error.message : "request failed"}).`);
    }
  }

  function addCall(call: ToolCall) {
    const brushNow = useMeshwick.getState().brush;
    const args = { ...call.arguments };
    if (brushNow && Object.keys(brushNow).length && !args.material) args.material = brushNow;
    const result = applyTool(useMeshwick.getState().scene, call.tool, args);
    const last = result.scene.nodes.at(-1)?.id ?? null;
    useMeshwick.getState().commit(result.scene, last);
    setStatus(result.note);
  }

  async function addPngMesh(file: File) {
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error ?? new Error("could not read the file"));
      reader.readAsDataURL(file);
    }).catch((error: unknown) => {
      setStatus(error instanceof Error ? error.message : "Could not read that PNG.");
      return "";
    });
    if (!dataUrl) return;
    const name = file.name.replace(/\.png$/i, "").slice(0, 40) || "PNG mesh";
    const args: Record<string, unknown> = { image: dataUrl, mode: imageMode, name };
    if (imageMode === "smooth") args.smoothingSteps = imageSmoothing;
    if (imageMode === "bevel") args.bevel = imageBevel;
    if (imageMode === "balloon") {
      args.inflate = imageInflate;
      if (imageSeam > 0) args.seam = imageSeam;
      if (imageWeld > 0) args.weld = imageWeld;
    }
    if (imageMode === "lowpoly") args.decimate = imageDecimate;
    const palette = imagePalette.split(/[\s,]+/).filter(Boolean);
    if (palette.length) args.palette = palette;
    const result = applyTool(useMeshwick.getState().scene, "meshwick_png_3d", args);
    setStatus(result.note);
    if (result.ok === false) return;
    useMeshwick.getState().commit(result.scene, result.scene.nodes.at(-1)?.id ?? null);
  }

  function saveLocalAsset() {
    const name = assetName.trim();
    if (!name) {
      setStatus("Name the asset before saving it.");
      return;
    }
    const state = useMeshwick.getState();
    const ids = state.selectedIds.length ? state.selectedIds : state.scene.nodes.map((node) => node.id);
    const result = assetFromScene(state.scene, ids, name, undefined, undefined, grabThumbnail(viewportCanvas()));
    if (!result.asset) {
      setStatus(result.error ?? "Could not save this asset.");
      return;
    }
    const library = useAssetLibrary.getState().assets;
    if (library.length >= ASSET_LIMIT) {
      setStatus(`Your asset library is full (${ASSET_LIMIT} assets).`);
      return;
    }
    if (assetLibraryBytes([...library, result.asset]) > ASSET_BYTES_LIMIT) {
      setStatus("Your asset library is at its local size limit. Delete an asset or remove an embedded image.");
      return;
    }
    useAssetLibrary.getState().add(result.asset);
    setAssetName("");
    setStatus(`Saved “${result.asset.name}” to your local library.`);
  }

  function addLocalAsset(asset: PrefabAsset) {
    const state = useMeshwick.getState();
    const count = state.scene.nodes.length;
    const slot: Vec3 = [((count % 4) - 1.5) * 1.4, 0, Math.floor(count / 4) * 1.4];
    const result = instantiateAsset(state.scene, asset, slot);
    if (result.error) {
      setStatus(result.error);
      return;
    }
    state.commit(result.scene, result.nodeIds[0] ?? null);
    setStatus(result.note);
  }

  function deleteLocalAsset(asset: PrefabAsset) {
    useAssetLibrary.getState().remove(asset.id);
    setStatus(`Deleted “${asset.name}” from your local library.`);
  }

  async function importModel(file: File) {
    const current = useMeshwick.getState().scene;
    if (current.nodes.length >= NODE_CAP) {
      setStatus(`Node cap reached (${NODE_CAP}). Delete a mesh before importing.`);
      return;
    }
    setStatus(`Reading ${file.name}…`);
    try {
      const { readModelFile } = await import("@/lib/meshwick/import-model");
      const model = await readModelFile(file);
      const sceneNow = useMeshwick.getState().scene;
      if (sceneNow.nodes.length >= NODE_CAP) {
        setStatus(`Node cap reached (${NODE_CAP}). Delete a mesh before importing.`);
        return;
      }
      const node: SceneNode = {
        id: `n${Math.random().toString(36).slice(2, 8)}`,
        name: model.name,
        kind: "model",
        shape: model.format,
        params: {},
        position: [0, 0, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
        pivot: [0, 0, 0],
        material: material(),
        visible: true,
        model,
      };
      useMeshwick.getState().commit({ ...sceneNow, nodes: [...sceneNow.nodes, node] }, node.id);
      useMeshwick.getState().frame("focus");
      setStatus(`Imported ${model.name} — ${model.triangles.toLocaleString()} tris. Use Pivot in the Inspector for hinges.`);
    } catch (error) {
      setStatus(`Import failed: ${error instanceof Error ? error.message : "unknown error"}`);
    }
  }

  async function refreshProjects() {
    try {
      setProjects(await fetchProjects());
    } catch {
      setProjects([]);
      setStatus("Server projects are unavailable.");
    }
  }

  async function saveServerProject(asNew = false) {
    if (projectBusy) return;
    setProjectBusy(true);
    const name = projectName.trim() || scene.name;
    try {
      const response = await fetch("/api/projects", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ...(asNew || !projectId ? {} : { id: projectId }),
          name,
          scene: useMeshwick.getState().scene,
        }),
      });
      const data = (await response.json()) as { project?: ProjectSummary; error?: string };
      if (!response.ok || !data.project) throw new Error(data.error || "save failed");
      setProjectId(data.project.id);
      setProjectName(data.project.name);
      setStatus(`Saved “${data.project.name}” to the server.`);
      await refreshProjects();
    } catch (error) {
      setStatus(`Server save failed: ${error instanceof Error ? error.message : "unknown error"}`);
    } finally {
      setProjectBusy(false);
    }
  }

  async function openServerProject(id: string) {
    if (projectBusy) return;
    setProjectBusy(true);
    try {
      const response = await fetch(`/api/projects?id=${encodeURIComponent(id)}`);
      const data = (await response.json()) as { project?: { name?: string; scene?: unknown }; error?: string };
      if (!response.ok || !data.project?.scene) throw new Error(data.error || "load failed");
      const loaded = sanitizeScene(data.project.scene);
      useMeshwick.getState().commit(loaded, null);
      setProjectId(id === "autosave" ? null : id);
      setProjectName(data.project.name ?? loaded.name);
      setStatus(`Opened “${data.project.name ?? loaded.name}” from the server.`);
    } catch (error) {
      setStatus(`Server load failed: ${error instanceof Error ? error.message : "unknown error"}`);
    } finally {
      setProjectBusy(false);
    }
  }

  async function deleteServerProject(id: string) {
    if (projectBusy) return;
    if (!window.confirm("Delete this server project? The open scene stays as it is.")) return;
    setProjectBusy(true);
    try {
      const response = await fetch(`/api/projects?id=${encodeURIComponent(id)}`, { method: "DELETE" });
      const data = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(data.error || "delete failed");
      if (projectId === id) setProjectId(null);
      setStatus("Server project deleted.");
      await refreshProjects();
    } catch (error) {
      setStatus(`Server delete failed: ${error instanceof Error ? error.message : "unknown error"}`);
    } finally {
      setProjectBusy(false);
    }
  }

  async function copySceneLink() {
    setStatus("Packing the scene into a link…");
    const packed = await encodeScenePermalink(useMeshwick.getState().scene);
    if (!packed.ok) {
      setStatus(packed.error);
      return;
    }
    const url = `${window.location.origin}${window.location.pathname}${packed.hash}`;
    try {
      await navigator.clipboard.writeText(url);
      setStatus("Scene link copied. It carries the scene itself: no account, no project, no server.");
    } catch {
      setStatus(`Copy failed, so the link stays here: ${url}`);
    }
  }

  async function forge() {
    const text = prompt.trim();
    if (text.length < 2 || busy) return;
    setBusy(true);
    setStatus("Asking the model for tool calls…");
    let plan = null as ReturnType<typeof localPlan> | null;
    let via = "Pattern planner";
    try {
      const remote = await planAsset({ data: { prompt: text, summary: describeScene(useMeshwick.getState().scene) } });
      if (remote.ok) {
        const parsed = normalizeModelPlan({
          title: remote.title,
          environment: remote.environment,
          operations: JSON.parse(remote.operationsJson) as unknown,
        });
        if (parsed) {
          plan = parsed;
          via = remote.repaired ? `${remote.model} — repaired` : remote.model;
        } else {
          via = "Pattern planner — model returned no usable calls";
        }
      } else {
        via = `Pattern planner — ${remote.error}`;
      }
    } catch {
      via = "Pattern planner — request failed";
    }
    if (!plan) plan = localPlan(text);
    if (!plan.operations.length) {
      setStatus(plan.note || "Nothing matched.");
      setBusy(false);
      return;
    }
    await execute(plan.operations, { replace, name: plan.title, environment: plan.environment, select: "none" });
    setStatus((current) => `${via}. ${current}`);
    setBusy(false);
    setSub("wire");
    if (!wide) setPanel("agent");
  }

  async function revertActivity(entry: ActivityView) {
    if (!entry.revertible) {
      setStatus(entry.revertNote ?? "This call has no retained snapshot to revert.");
      return;
    }
    setStatus(`Reverting ${entry.tool}…`);
    try {
      const response = await fetch("/api/mcp", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json", "mcp-session-id": sid.current },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: Date.now(),
          method: "tools/call",
          params: { name: "meshwick_revert_activity", arguments: { id: entry.id } },
        }),
      });
      const data = await response.json();
      setWireText(JSON.stringify(stripImage(data), null, 2));
      const result = data?.result;
      const note = result?.content?.find((item: { type?: string; text?: string }) => item?.type === "text")?.text;
      if (result?.isError) {
        setStatus(typeof note === "string" ? note : "Could not revert that call.");
        return;
      }
      const next = result?.structuredContent?.scene;
      if (!next) throw new Error(data?.error?.message || "MCP returned no scene");
      const clean = sanitizeScene(next);
      pushed.current = JSON.stringify(clean);
      rev.current = null;
      useMeshwick.getState().commit(clean, null);
      const log = result?.structuredContent?.activity;
      if (Array.isArray(log)) setActivity(log as ActivityView[]);
      if (typeof result?.structuredContent?.activityRev === "number") activityRev.current = result.structuredContent.activityRev;
      setStatus(typeof note === "string" ? note : `Reverted ${entry.tool}.`);
      setSub("wire");
    } catch (error) {
      setStatus(`Could not revert: ${error instanceof Error ? error.message : "request failed"}`);
    }
  }

  async function grab() {
    setStatus("Capturing the viewport…");
    try {
      const response = await fetch("/api/mcp", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json", "mcp-session-id": sid.current },
        body: JSON.stringify({ jsonrpc: "2.0", id: Date.now(), method: "tools/call", params: { name: "meshwick_screenshot", arguments: { fresh: true } } }),
      });
      const data = await response.json();
      const image = Array.isArray(data?.result?.content) ? data.result.content.find((item: { type?: string; data?: string; mimeType?: string }) => item?.type === "image") : null;
      if (image?.data) setShotUrl(`data:${image.mimeType || "image/jpeg"};base64,${image.data}`);
      const note = data?.result?.content?.find((item: { type?: string; text?: string }) => item?.type === "text")?.text;
      setStatus(typeof note === "string" ? note : "Viewport captured");
      setWireText(JSON.stringify(stripImage(data), null, 2));
      setSub("wire");
      if (!wide) setPanel("agent");
    } catch {
      setStatus("Could not capture the viewport.");
    }
  }
  async function spin() {
    setStatus("Spinning the turntable…");
    const id = useMeshwick.getState().selectedId;
    try {
      const response = await fetch("/api/mcp", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json", "mcp-session-id": sid.current },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: Date.now(),
          method: "tools/call",
          params: { name: "meshwick_turntable", arguments: { scene: useMeshwick.getState().scene, ...(id ? { id } : {}) } },
        }),
      });
      const data = await response.json();
      const image = Array.isArray(data?.result?.content)
        ? data.result.content.find((item: { type?: string; data?: string; mimeType?: string }) => item?.type === "image")
        : null;
      if (image?.data) setShotUrl(`data:${image.mimeType || "image/jpeg"};base64,${image.data}`);
      const note = data?.result?.content?.find((item: { type?: string; text?: string }) => item?.type === "text")?.text;
      setStatus(typeof note === "string" ? note : "Turntable captured");
      setWireText(JSON.stringify(stripImage(data), null, 2));
      setSub("wire");
      if (!wide) setPanel("agent");
    } catch {
      setStatus("Turntable failed.");
    }
  }
  async function poseSheet() {
    const state = useMeshwick.getState();
    const source = viewportCanvas();
    const rig = state.scene.rigs.find((item) => state.selectedIds.includes(item.nodeId));
    if (!rig) {
      setStatus("Select a rigged mesh to capture a pose sheet.");
      return;
    }
    if (!source) {
      setStatus("Open the viewport to capture a pose sheet.");
      return;
    }
    const previous = state.playhead;
    const wasPlaying = state.playing;
    const duration = Math.max(0.1, state.scene.animation.duration);
    const times = [0, 0.33, 0.66, 1].map((fraction) => Math.round(fraction * duration * 100) / 100);
    setStatus("Capturing four poses…");
    state.setPlaying(false);
    try {
      const shots: { url: string; time: number }[] = [];
      for (const time of times) {
        state.setPlayhead(time);
        await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
        const url = grabThumbnail(source);
        if (!url) throw new Error("empty frame");
        shots.push({ url, time });
      }
      const images = await Promise.all(
        shots.map(
          ({ url }) =>
            new Promise<HTMLImageElement>((resolve, reject) => {
              const image = new Image();
              image.onload = () => resolve(image);
              image.onerror = () => reject(new Error("frame decode failed"));
              image.src = url;
            }),
        ),
      );
      const width = 360;
      const height = Math.max(90, Math.round((images[0].height / images[0].width) * width));
      const label = 24;
      const sheet = document.createElement("canvas");
      sheet.width = width * 2;
      sheet.height = (height + label) * 2;
      const ctx = sheet.getContext("2d");
      if (!ctx) throw new Error("no 2d context");
      ctx.fillStyle = "#141210";
      ctx.fillRect(0, 0, sheet.width, sheet.height);
      images.forEach((image, index) => {
        const x = (index % 2) * width;
        const y = Math.floor(index / 2) * (height + label);
        ctx.drawImage(image, x, y, width, height);
        ctx.fillStyle = "#1b1815";
        ctx.fillRect(x, y + height, width, label);
        ctx.fillStyle = "#f1e4d0";
        ctx.font = "600 12px ui-sans-serif, system-ui, sans-serif";
        ctx.textBaseline = "middle";
        ctx.fillText(`${rig.name} · ${shots[index].time.toFixed(2)}s`, x + 10, y + height + label / 2);
      });
      setShotUrl(sheet.toDataURL("image/jpeg", 0.82));
      setStatus(`Pose sheet captured for ${rig.name}.`);
      if (!wide) setPanel("agent");
    } catch {
      setStatus("Could not capture the pose sheet. Keep the viewport open and try again.");
    } finally {
      state.setPlayhead(previous);
      state.setPlaying(wasPlaying);
    }
  }

  function paintShader(shader: ShaderId) {
    const id = useMeshwick.getState().selectedId;
    const result = applyTool(useMeshwick.getState().scene, "meshwick_set_shader", id ? { id, shader } : { shader });
    useMeshwick.getState().setBrush({ ...useMeshwick.getState().brush, shader });
    if (result.scene.nodes.length) useMeshwick.getState().commit(result.scene, id);
    setStatus(result.note);
  }

  function applyBrush(mat: Partial<MaterialSpec>) {
    useMeshwick.getState().setBrush(mat);
    const id = useMeshwick.getState().selectedId;
    if (!id) return;
    useMeshwick.getState().patchNode(id, (node) => ({ ...node, material: mergeMaterial(node.material, mat) }), true);
  }

  const showLibrary = wide || panel === "library";
  const showTree = wide || panel === "tree";
  const showInspect = wide || panel === "inspect";
  const showAgent = wide || panel === "agent";
  const sideOn = wide || panel === "library" || panel === "tree";
  const dockOn = wide || panel === "inspect" || panel === "agent";

  return (
    <div className="meshwick">
      <header className="meshwick-top">
        <div className="brand">
          <img className="mark" src="/favicon.svg" alt="" aria-hidden="true" width={28} height={28} />
          <div>
            <strong>Meshwick</strong>
            <span>MCP asset studio</span>
          </div>
        </div>
        <input
          className="name-input"
          aria-label="Scene name"
          value={scene.name}
          onChange={(event) => useMeshwick.getState().replaceSilent({ ...scene, name: event.target.value.slice(0, 48) })}
        />
        <div className="cluster">
          <button type="button" className="icon-btn" aria-label="Undo" disabled={!past} onClick={() => useMeshwick.getState().undo()}>
            <Undo2 />
          </button>
          <button type="button" className="icon-btn" aria-label="Redo" disabled={!future} onClick={() => useMeshwick.getState().redo()}>
            <Redo2 />
          </button>
          <span className="sep" />
          <GizmoButton mode="translate" current={tool} label="Move" icon={<Move />} />
          <GizmoButton mode="rotate" current={tool} label="Rotate" icon={<RotateCw />} />
          <GizmoButton mode="scale" current={tool} label="Scale" icon={<Scaling />} />
          <button type="button" className={snap ? "icon-btn is-on" : "icon-btn"} aria-pressed={snap} onClick={() => useMeshwick.getState().setSnap(!snap)}>
            Snap
          </button>
          <button type="button" className="icon-btn" aria-label="Frame" onClick={() => useMeshwick.getState().frame("focus")}>
            <Focus />
          </button>
          <button type="button" className="icon-btn" aria-label="Zoom in" onClick={() => useMeshwick.getState().zoomBy(0.75)}>
            <ZoomIn />
          </button>
          <button type="button" className="icon-btn" aria-label="Zoom out" onClick={() => useMeshwick.getState().zoomBy(1.33)}>
            <ZoomOut />
          </button>
          <button type="button" className="icon-btn" aria-label="Screenshot" onClick={() => void grab()}>
            <Camera />
          </button>
        </div>
        <div className="cluster">
          <button type="button" className="icon-btn" onClick={() => useMeshwick.getState().frame("iso")}>Iso</button>
          <button type="button" className="icon-btn" onClick={() => useMeshwick.getState().frame("front")}>Front</button>
          <button type="button" className="icon-btn" onClick={() => useMeshwick.getState().frame("top")}>Top</button>
          <button type="button" className="icon-btn" onClick={() => void spin()}>Spin</button>
          <button type="button" className="icon-btn" disabled={!poseRig} title={poseRig ? `Capture four poses of ${poseRig.name}` : "Select a rigged mesh first"} onClick={() => void poseSheet()}>
            Pose sheet
          </button>
          <button type="button" className={wire ? "icon-btn is-on" : "icon-btn"} aria-pressed={wire} onClick={() => useMeshwick.getState().setWire(!wire)}>
            Wire
          </button>
          <button type="button" className={axes ? "icon-btn is-on" : "icon-btn"} aria-pressed={axes} onClick={() => useMeshwick.getState().setAxes(!axes)}>
            Axes
          </button>
          <details className="menu">
            <summary className={viewMode === "studio" ? "icon-btn" : "icon-btn is-on"}>
              {VIEW_MODES.find((mode) => mode.id === viewMode)?.label ?? "View"}
            </summary>
            <div className="menu-pop">
              {VIEW_MODES.map((mode) => (
                <button key={mode.id} type="button" className={viewMode === mode.id ? "is-on" : ""} title={mode.hint} onClick={() => useMeshwick.getState().setViewMode(mode.id)}>
                  {mode.label}
                </button>
              ))}
            </div>
          </details>
          <details className="menu">
            <summary className="icon-btn">
              <Download /> Export
            </summary>
            <div className="menu-pop">
              <button type="button" onClick={() => modelRef.current?.click()}>
                <Upload /> Import GLB / OBJ
              </button>
              <button type="button" onClick={() => fileRef.current?.click()}>
                <Upload /> Import Meshwick scene
              </button>
              <p className="muted">Models up to 8 MB are embedded in this project. Pivot is in the Inspector.</p>
              <button type="button" onClick={() => exportGlb(`${slugName(scene.name)}.glb`, null, scene.animation, scene.rigs)}>glTF scene</button>
              <button type="button" disabled={!selectedIds.length} onClick={() => exportGlb(`${slugName(exportLabel)}.glb`, selectedIds, scene.animation, scene.rigs)}>
                glTF selection ({selectedIds.length})
              </button>
              <button type="button" onClick={() => exportObj(`${slugName(scene.name)}.obj`)}>OBJ scene</button>
              <button type="button" disabled={!selectedIds.length} onClick={() => exportObj(`${slugName(exportLabel)}.obj`, selectedIds)}>
                OBJ selection ({selectedIds.length})
              </button>
              <button type="button" onClick={() => exportStl(`${slugName(scene.name)}.stl`)}>STL scene</button>
              <button type="button" disabled={!selectedIds.length} onClick={() => exportStl(`${slugName(exportLabel)}.stl`, selectedIds)}>
                STL selection ({selectedIds.length})
              </button>
              <p className="muted">Game shaders export as their base color unless baked to an image. PBR textures stay in the file. Rigged meshes export their skeleton and pose animation in GLB. Selections and groups export as one mesh file.</p>
              <button type="button" onClick={() => exportJson(`${slugName(scene.name)}.meshwick.json`, scene)}>Scene JSON</button>
              <button type="button" onClick={() => void copySceneLink()}>Copy scene link</button>
              <p className="muted">A link packs the scene into the URL and opens it in any studio, with no account or project behind it. Links are capped at 120 KB, so a scene with embedded models or textures needs Scene JSON or a saved project instead.</p>
            </div>
          </details>
          <input
            ref={modelRef}
            type="file"
            accept=".glb,.obj"
            hidden
            aria-label="Import model file"
            onChange={async (event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) await importModel(file);
            }}
          />
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            hidden
            onChange={async (event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (!file) return;
              try {
                const loaded = sanitizeScene(JSON.parse(await file.text()));
                useMeshwick.getState().commit(loaded, null);
                setStatus(`Imported ${loaded.nodes.length} nodes`);
              } catch {
                setStatus("That file is not a Meshwick scene.");
              }
            }}
          />
        </div>
      </header>
      <div className="meshwick-body">
        <aside className={sideOn ? "meshwick-side is-on" : "meshwick-side"}>
          {showLibrary && (
            <section className="pane meshwick-library">
              <header className="pane-h">Library</header>
              <div className="pane-scroll">
                <p className="kicker">My assets</p>
                <div className="asset-save">
                  <input
                    className="project-name"
                    aria-label="Asset name"
                    placeholder="Name this prefab"
                    value={assetName}
                    maxLength={48}
                    onChange={(event) => setAssetName(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") saveLocalAsset();
                    }}
                  />
                  <button type="button" className="btn" disabled={!scene.nodes.length || !assetName.trim()} onClick={saveLocalAsset}>
                    <Save /> Save
                  </button>
                </div>
                <p className="muted">Saves selected meshes, or the whole scene when nothing is selected. Stored locally in this browser.</p>
                {assets.length === 0 ? (
                  <p className="muted">No saved assets yet. Build something, name it, and save it here.</p>
                ) : (
                  <div className="asset-grid">
                    {assets.map((asset) => (
                      <div key={asset.id} className="asset-card">
                        <button
                          type="button"
                          className="asset-main"
                          title={asset.description || `Add ${asset.name}`}
                          onClick={() => addLocalAsset(asset)}
                        >
                          {asset.thumbnail ? (
                            <img className="asset-thumb" src={asset.thumbnail} alt="" />
                          ) : (
                            <span className="asset-swatch" style={{ background: asset.color }} aria-hidden="true" />
                          )}
                          <span>
                            <strong>{asset.name}</strong>
                            <em>{asset.nodes.length} mesh{asset.nodes.length === 1 ? "" : "es"}{asset.tags.length ? ` · ${asset.tags.join(" · ")}` : ""}</em>
                            {asset.description && <em>{asset.description}</em>}
                          </span>
                        </button>
                        <button
                          type="button"
                          className="icon-btn tiny"
                          aria-label={`Delete ${asset.name}`}
                          onClick={() => deleteLocalAsset(asset)}
                        >
                          <Trash2 />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
                <Shelf
                  title="Primitives"
                  items={PRIMITIVES.map((id) => ({ id, label: id }))}
                  onPick={(id) => addCall({ tool: "meshwick_add_primitive", arguments: { shape: id as Primitive } })}
                />
                <Shelf
                  title="Kits"
                  items={KITS.map((id) => ({ id, label: id }))}
                  onPick={(id) => addCall({ tool: "meshwick_add_kit", arguments: { kit: id as KitId } })}
                />
                <Shelf
                  title="Lowpoly"
                  items={LOWPOLY.map((id) => ({ id, label: id }))}
                  onPick={(id) => addCall({ tool: "meshwick_add_lowpoly", arguments: { preset: id as LowpolyId } })}
                />
                <Shelf
                  title="Characters"
                  items={[{ id: "soldier", label: "soldier" }]}
                  onPick={() => addCall({ tool: "meshwick_add_character", arguments: { preset: "soldier" } })}
                />
                <Shelf
                  title="Image presets"
                  items={IMAGE_PRESET_SPECS.map(({ id, label }) => ({ id, label }))}
                  onPick={(id) => addCall({ tool: "meshwick_png_3d", arguments: { preset: id } })}
                />
                <p className="kicker">Image to 3D</p>
                <div className="row-actions">
                  <select
                    value={imageMode}
                    aria-label="Image to 3D mode"
                    onChange={(event) => setImageMode(event.target.value as ImageMode)}
                  >
                    {IMAGE_MODES.map((mode) => (
                      <option key={mode} value={mode}>{mode}</option>
                    ))}
                  </select>
                  <label className="btn">
                    <Upload /> PNG
                    <input
                      type="file"
                      accept="image/png"
                      hidden
                      onChange={(event) => {
                        const file = event.target.files?.[0];
                        if (file) void addPngMesh(file);
                        event.target.value = "";
                      }}
                    />
                  </label>
                </div>
                <div className="png-options">
                  {imageMode === "smooth" ? (
                    <label className="field">
                      Smoothing steps
                      <input
                        type="number"
                        min={0}
                        max={8}
                        step={1}
                        value={imageSmoothing}
                        onChange={(event) => setImageSmoothing(Number(event.target.value))}
                      />
                    </label>
                  ) : null}
                  {imageMode === "bevel" ? (
                    <label className="field">
                      Bevel width
                      <input
                        type="number"
                        min={0}
                        max={0.9}
                        step={0.05}
                        value={imageBevel}
                        onChange={(event) => setImageBevel(Number(event.target.value))}
                      />
                    </label>
                  ) : null}
                  {imageMode === "balloon" ? (
                    <>
                      <label className="field">
                        Balloon power
                        <input
                          type="number"
                          min={0.5}
                          max={4}
                          step={0.05}
                          value={imageInflate}
                          onChange={(event) => setImageInflate(Number(event.target.value))}
                        />
                      </label>
                      <label className="field">
                        Seam crinkles
                        <input
                          type="number"
                          min={0}
                          max={1}
                          step={0.05}
                          value={imageSeam}
                          onChange={(event) => setImageSeam(Number(event.target.value))}
                        />
                      </label>
                      <label className="field">
                        Membrane weld
                        <input
                          type="number"
                          min={0}
                          max={1}
                          step={0.05}
                          value={imageWeld}
                          onChange={(event) => setImageWeld(Number(event.target.value))}
                        />
                      </label>
                    </>
                  ) : null}
                  {imageMode === "lowpoly" ? (
                    <label className="field">
                      Keep triangles
                      <input
                        type="number"
                        min={0.02}
                        max={0.98}
                        step={0.05}
                        value={imageDecimate}
                        onChange={(event) => setImageDecimate(Number(event.target.value))}
                      />
                    </label>
                  ) : null}
                  <label className="field png-palette">
                    Palette
                    <input
                      value={imagePalette}
                      placeholder="Optional: #c2a878, #7a4b2a"
                      onChange={(event) => setImagePalette(event.target.value)}
                    />
                  </label>
                </div>
                <Shelf
                  title="Generators"
                  items={[
                    { id: "gear", label: "gear" },
                    { id: "rack", label: "rack" },
                    { id: "chain", label: "chain" },
                    { id: "rope", label: "rope" },
                  ]}
                  onPick={(id) =>
                    addCall({
                      tool: id === "rope" ? "meshwick_rope" : "meshwick_gear",
                      arguments: id === "rope" || id === "gear" ? {} : { style: id },
                    })
                  }
                />
                <Shelf
                  title="Turned"
                  items={LATHES.map((id) => ({ id, label: id }))}
                  onPick={(id) => addCall({ tool: "meshwick_add_lathe", arguments: { preset: id } })}
                />
                <Shelf
                  title="Extruded"
                  items={EXTRUDES.map((id) => ({ id, label: id }))}
                  onPick={(id) => addCall({ tool: "meshwick_add_extrude", arguments: { preset: id } })}
                />
                <p className="kicker">Brush</p>
                <div className="swatches">
                  {BRUSHES.map((item) => (
                    <button
                      key={item.label}
                      type="button"
                      className={brush.texture === item.texture && brush.color === item.mat.color ? "swatch is-on" : "swatch"}
                      onClick={() => applyBrush(item.mat)}
                      aria-label={item.label}
                    >
                      <TexThumb kind={item.texture} />
                      <span>{item.label}</span>
                    </button>
                  ))}
                </div>
                {SHADER_GROUPS.map((group) => (
                  <div key={group}>
                    <p className="kicker">{group}</p>
                    <div className="shelf">
                      {SHADERS.filter((shader) => shader.group === group).map((shader) => (
                        <button
                          key={shader.id}
                          type="button"
                          className={brush.shader === shader.id ? "kit-btn is-on" : "kit-btn"}
                          style={{ boxShadow: `inset 3px 0 0 ${shader.swatch}` }}
                          onClick={() => paintShader(shader.id)}
                        >
                          {shader.label}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}
          {showTree && (
            <section className="pane meshwick-tree">
              <header className="pane-h">
                Outliner
                <button
                  type="button"
                  className="text-btn"
                  onClick={() => {
                    useMeshwick.getState().setPlaying(false);
                    useMeshwick.getState().setPlayhead(0);
                    useMeshwick.getState().commit({ ...scene, nodes: [], lights: [], groups: [] }, null);
                  }}
                >
                  Clear
                </button>
              </header>
              <div className="pane-scroll">
                {scene.nodes.length === 0 && <p className="muted">Nothing on the floor yet.</p>}
                {scene.groups.length > 0 && (
                  <>
                    <p className="kicker">Groups</p>
                    <GroupRows groups={scene.groups} depth={0} selectedIds={selectedIds} />
                  </>
                )}
                {scene.nodes.map((node) => {
                  const lodInfo = findLodForNode(scene.lods, node.id);
                  const rigInfo = scene.rigs.find((rig) => rig.nodeId === node.id);
                  return (
                    <div key={node.id} className={selectedIds.includes(node.id) ? "row is-on" : "row"}>
                      <button
                        type="button"
                        className="row-main"
                        onClick={(event) =>
                          useMeshwick.getState().select(node.id, event.shiftKey || event.metaKey || event.ctrlKey)
                        }
                      >
                        <Box />
                        <span>{node.name}</span>
                        <em>{node.shape}{lodInfo ? ` · L${lodInfo.index}` : ""}{rigInfo ? " · rig" : ""}</em>
                      </button>
                      <button
                        type="button"
                        className="icon-btn tiny"
                        aria-label={node.visible ? "Hide" : "Show"}
                        onClick={() => useMeshwick.getState().patchNode(node.id, (item) => ({ ...item, visible: !item.visible }), true)}
                      >
                        {node.visible ? <Eye /> : <EyeOff />}
                      </button>
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </aside>
        <div className="meshwick-stage">
          {mounted ? <ClientViewport /> : <div className="stage-wait">Opening the viewport</div>}
          {pivotPick && selectedIds.length === 1 && (
            <div className="pivot-hint">Click the mesh to place its pivot · P or Esc cancels</div>
          )}
          {scene.nodes.length === 0 && (
            <div className="empty">
              <div className="empty-card">
                <p className="kicker">Empty floor</p>
                <h2>Block out a prop. Hand the same tools to an agent.</h2>
                <p>Kits, flat-shaded lowpoly meshes, and procedural textures share one scene document with the MCP endpoint.</p>
                <div className="empty-actions">
                  <button type="button" className="btn btn-primary" onClick={() => void execute([{ tool: "meshwick_recipe", arguments: { recipe: "desert_camp" } }], { replace: true })}>
                    Desert camp
                  </button>
                  <button type="button" className="btn" onClick={() => void execute([{ tool: "meshwick_recipe", arguments: { recipe: "reliquary" } }], { replace: true })}>
                    Reliquary
                  </button>
                  <button type="button" className="btn" onClick={() => void execute([
                    { tool: "meshwick_add_lowpoly", arguments: { preset: "pine", position: [-1.5, 0, 0.2] } },
                    { tool: "meshwick_add_lowpoly", arguments: { preset: "hero", position: [0, 0, 0.15] } },
                    { tool: "meshwick_add_lowpoly", arguments: { preset: "boulder", position: [1.45, 0, 0] } },
                    { tool: "meshwick_add_lowpoly", arguments: { preset: "crystal", position: [0.15, 0, -1.25] } },
                  ], { replace: true, name: "Lowpoly" })}>
                    Lowpoly set
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
        <aside className={dockOn ? "meshwick-dock is-on" : "meshwick-dock"}>
          {showInspect && (
            <section className="pane">
              <header className="pane-h">Inspector</header>
              <div className="pane-scroll">
                {selectedIds.length > 1 ? (
                  <MultiInspector ids={selectedIds} onNote={setStatus} />
                ) : selected ? (
                  <Inspector node={selected} />
                ) : (
                  <p className="muted">Select a mesh to edit transforms and materials. Shift-click adds to the selection. 1 move, 2 rotate, 3 scale, F frames it.</p>
                )}
                <AnimationTimeline node={selected} />
                <p className="kicker">Environment</p>
                <div className="env-row">
                  {(["studio", "dusk", "noon", "night"] as EnvironmentId[]).map((id) => (
                    <button
                      key={id}
                      type="button"
                      className={scene.environment === id ? "chip is-on" : "chip"}
                      onClick={() => useMeshwick.getState().commit({ ...scene, environment: id })}
                    >
                      {id === "night" ? <Moon /> : <Sun />}
                      {id}
                    </button>
                  ))}
                </div>
                <p className="kicker">Server projects</p>
                <div className="project-save">
                  <input
                    className="project-name"
                    aria-label="Project name"
                    placeholder={scene.name}
                    value={projectName}
                    onChange={(event) => setProjectName(event.target.value.slice(0, 48))}
                  />
                  <button type="button" className="btn" disabled={projectBusy} onClick={() => void saveServerProject()}>
                    <Save /> {projectId ? "Update" : "Save"}
                  </button>
                  <button type="button" className="btn" disabled={projectBusy} onClick={() => void saveServerProject(true)}>
                    New
                  </button>
                  <button type="button" className="icon-btn" aria-label="Refresh server projects" onClick={() => void refreshProjects()}>
                    <RefreshCw />
                  </button>
                </div>
                {visibleProjects.length === 0 ? (
                  <p className="muted">No server saves yet. Saves survive restarts.</p>
                ) : (
                  <div className="project-list">
                    {visibleProjects.map((project) => (
                      <div key={project.id} className="row">
                        <button
                          type="button"
                          className="row-main"
                          title={`Updated ${project.updatedAt}`}
                          onClick={() => void openServerProject(project.id)}
                        >
                          <Layers />
                          <span>{project.name}</span>
                          <em>
                            {project.nodes}
                            {project.id === "autosave" ? " · auto" : ""}
                          </em>
                        </button>
                        <button
                          type="button"
                          className="icon-btn tiny"
                          aria-label={`Delete ${project.name}`}
                          onClick={() => void deleteServerProject(project.id)}
                        >
                          <Trash2 />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
                <p className="muted">Autosaves to this server every few seconds.</p>
              </div>
            </section>
          )}
          {showAgent && (
            <section className="pane">
              <header className="pane-h">
                <span>Forge</span>
                <div className="subtabs">
                  <button type="button" className={sub === "brief" ? "is-on" : ""} onClick={() => setSub("brief")}>Brief</button>
                  <button type="button" className={sub === "wire" ? "is-on" : ""} onClick={() => setSub("wire")}>Wire</button>
                </div>
              </header>
              <div className="pane-scroll">
                {sub === "brief" ? (
                  <>
                    <textarea className="brief" value={prompt} onChange={(event) => setPrompt(event.target.value)} rows={4} aria-label="Asset brief" />
                    <label className="check">
                      <input type="checkbox" checked={replace} onChange={(event) => setReplace(event.target.checked)} />
                      Replace the floor
                    </label>
                    <button type="button" className="btn btn-primary wide" disabled={busy} onClick={() => void forge()}>
                      <Sparkles />
                      {busy ? "Forging…" : "Forge with AI"}
                    </button>
                    <p className="status-line">{status}</p>
                    <p className="kicker">Layouts</p>
                    <div className="layout-grid">
                      {LAYOUTS.map((layout) => (
                        <button key={layout.id} type="button" className="chip" onClick={() => void execute([{ tool: "meshwick_recipe", arguments: { recipe: layout.id } }], { replace: true })}>
                          {layout.label}
                        </button>
                      ))}
                    </div>
                  </>
                ) : (
                  <WirePane
                    sid={sid.current}
                    copied={copied}
                    wireText={wireText}
                    onCopy={async () => {
                      const origin = window.location.origin;
                      const join = `${origin}/api/mcp?session=${encodeURIComponent(sid.current)}`;
                      await navigator.clipboard.writeText(`{\n  "mcpServers": {\n    "meshwick": { "url": "${join}" }\n  }\n}`);
                      setCopied(true);
                    }}
                    onRun={async () => {
                      const response = await fetch("/api/mcp", {
                        method: "POST",
                        headers: { "content-type": "application/json", "mcp-session-id": sid.current },
                        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
                      });
                      setWireText(JSON.stringify(stripImage(await response.json()), null, 2));
                    }}
                    onShot={() => void grab()}
                    onRevert={(entry) => void revertActivity(entry)}
                    activity={activity}
                    shotUrl={shotUrl}
                  />
                )}
              </div>
            </section>
          )}
        </aside>
      </div>
      <footer className="meshwick-status">
        <span>{scene.nodes.length} nodes</span>
        {selectedIds.length > 1 && <span>{selectedIds.length} selected</span>}
        <span>≈ {tris} tris</span>
        <span className="hide-sm">{scene.environment}</span>
        <span className="hide-sm meshwick-hints">Shift-click multi · Ctrl G group · F frame · P pivot</span>
        <span className="status-grow">{status}</span>
      </footer>
      <nav className="meshwick-tabs" aria-label="Panels">
        {(["library", "tree", "inspect", "agent"] as Panel[]).map((id) => (
          <button key={id} type="button" className={panel === id ? "is-on" : ""} onClick={() => setPanel(id)}>
            {id}
          </button>
        ))}
      </nav>
    </div>
  );
}

function ClientViewport() {
  const [View, setView] = useState<((props: Record<string, never>) => ReactNode) | null>(null);
  useEffect(() => {
    void import("./Viewport").then((mod) => setView(() => mod.Viewport));
  }, []);
  if (!View) return <div className="stage-wait">Opening the viewport</div>;
  return <View />;
}

function GizmoButton({ mode, current, label, icon }: { mode: Gizmo; current: Gizmo; label: string; icon: ReactNode }) {
  return (
    <button type="button" className={current === mode ? "icon-btn is-on" : "icon-btn"} aria-label={label} aria-pressed={current === mode} onClick={() => useMeshwick.getState().setTool(mode)}>
      {icon}
    </button>
  );
}

function Shelf({ title, items, onPick }: { title: string; items: { id: string; label: string }[]; onPick: (id: string) => void }) {
  return (
    <>
      <p className="kicker">{title}</p>
      <div className="shelf">
        {items.map((item) => (
          <button key={item.id} type="button" className="kit-btn" onClick={() => onPick(item.id)}>
            {item.label}
          </button>
        ))}
      </div>
    </>
  );
}

function MultiInspector({ ids, onNote }: { ids: string[]; onNote: (text: string) => void }) {
  const [name, setName] = useState("Assembly");
  const [lodName, setLodName] = useState("LOD set");
  const [exactBoolean, setExactBoolean] = useState(true);
  const scene = useMeshwick((state) => state.scene);
  const selected = new Set(ids);
  const group = scene.groups.find((item) => {
    const members = groupNodeIds(scene.groups, item.id);
    return members.length === selected.size && members.every((id) => selected.has(id));
  });
  const lodMembership = scene.lods.find((lod) => lod.levels.some((level) => selected.has(level.nodeId)));
  const containing = deepestGroupForNodes(scene.groups, ids);
  const containingIds = containing ? groupNodeIds(scene.groups, containing.id) : [];
  const rigged = ids.map((id) => scene.rigs.find((item) => item.nodeId === id)).find(Boolean);
  const socketProp = ids.find((id) => id !== rigged?.nodeId);
  const run = (tool: string, args: Record<string, unknown>, clear: boolean) => {
    const result = applyTool(useMeshwick.getState().scene, tool, args);
    onNote(result.note);
    if (result.ok === false) return;
    useMeshwick.getState().commit(result.scene, clear ? null : undefined);
  };
  const runExact = async (tool: string, args: Record<string, unknown>, clear: boolean) => {
    const result = await applyBooleanTool(useMeshwick.getState().scene, { ...args, engine: "auto" });
    onNote(result.note);
    if (result.ok === false) return;
    useMeshwick.getState().commit(result.scene, clear ? null : undefined);
  };
  const checkAssembly = () => {
    const result = applyTool(useMeshwick.getState().scene, "meshwick_assembly_qa", { ids, tolerance: 0.01 });
    if (result.ok === false) {
      onNote(result.note);
      return;
    }
    try {
      const report = JSON.parse(result.note) as { summary?: string };
      onNote(typeof report.summary === "string" ? report.summary.split("\n")[0] : result.note);
    } catch {
      onNote(result.note);
    }
  };
  return (
    <div className="inspector">
      <p className="muted">
        {ids.length} meshes selected. Shift-click adds or removes. The viewport gizmo transforms them together.
      </p>
      <label className="field">
        Group name
        <input value={name} onChange={(event) => setName(event.target.value.slice(0, 48))} />
      </label>
      <label className="field">
        LOD set name
        <input value={lodName} onChange={(event) => setLodName(event.target.value.slice(0, 48))} />
      </label>
      <div className="row-actions">
        <button
          type="button"
          className="btn"
          disabled={Boolean(lodMembership) || ids.length < 2}
          onClick={() => run("meshwick_create_lod", { ids, name: lodName }, false)}
        >
          <Layers /> Create LOD
        </button>
        <button
          type="button"
          className="btn btn-primary"
          disabled={Boolean(group)}
          onClick={() => run("meshwick_group", { ids, name }, false)}
        >
          <Layers /> Group
        </button>
        {group && (
          <button type="button" className="btn" onClick={() => run("meshwick_ungroup", { id: group.id }, false)}>
            Ungroup {group.name}
          </button>
        )}
        {!group && containing && containingIds.length > ids.length && (
          <button type="button" className="btn" onClick={() => useMeshwick.getState().selectMany(containingIds)}>
            Select {containing.name} ({containingIds.length})
          </button>
        )}
        <button type="button" className="btn" onClick={() => run("meshwick_ground", { ids }, false)}>
          Ground
        </button>
        <button
          type="button"
          className="btn"
          disabled={ids.length < 2}
          onClick={() => run("meshwick_merge", { ids, name: `${name} merged` }, false)}
        >
          Merge
        </button>
        <button type="button" className="btn" onClick={() => run("meshwick_scatter", { ids, count: 8, radius: 2.5 }, false)}>
          Scatter
        </button>
        <button
          type="button"
          className="btn"
          onClick={() =>
            run("meshwick_path_array", { ids, points: [[-2.5, 0, 0], [0, 0, 0], [2.5, 0, 0]], count: 5, smooth: 2 }, false)
          }
        >
          Array
        </button>
        <button
          type="button"
          className="btn"
          disabled={!rigged || !socketProp}
          title={rigged ? `Socket the other selection into ${rigged.name}` : "Select a rigged mesh and a prop"}
          onClick={() => {
            if (rigged && socketProp) run("meshwick_attach", { id: socketProp, rig: rigged.id, bone: "hand" }, false);
          }}
        >
          Socket
        </button>
        <label className="check-toggle" title="Use the exact Manifold kernel when both meshes are closed">
          <input type="checkbox" checked={exactBoolean} onChange={(event) => setExactBoolean(event.target.checked)} />
          Exact CSG
        </label>
        {(["union", "subtract", "intersect"] as const).map((op) => (
          <button
            key={op}
            type="button"
            className="btn"
            disabled={ids.length !== 2}
            onClick={() => {
              if (exactBoolean) void runExact("meshwick_boolean", { a: ids[0], b: ids[1], op }, true);
              else run("meshwick_boolean", { a: ids[0], b: ids[1], op }, true);
            }}
          >
            {op === "union" ? "Union" : op === "subtract" ? "Subtract" : "Intersect"}
          </button>
        ))}
        <button type="button" className="btn" onClick={checkAssembly}>
          <Check /> Assembly QA
        </button>
        <button type="button" className="btn danger" onClick={() => run("meshwick_delete", { ids }, true)}>
          <Trash2 /> Delete
        </button>
      </div>
      {lodMembership ? (
        <p className="muted">
          This selection includes “{lodMembership.name}”. Select a single level to preview and edit it, or
          unlink the set from the Inspector.
        </p>
      ) : null}
      {group ? (
        <p className="muted">“{group.name}” is grouped; use the gizmo to move the assembly.</p>
      ) : containing ? (
        <p className="muted">
          Selection overlaps “{containing.name}” ({ids.length} of {containingIds.length} meshes). Group a subset to
          make it a child assembly; select the whole group to ungroup it.
        </p>
      ) : null}
    </div>
  );
}

function ModelMaterialSlots({ node }: { node: SceneNode }) {
  const slots = node.model?.materialSlots ?? [];
  const base = useRef<ReturnType<typeof useMeshwick.getState>["scene"] | null>(null);
  const patch = (slotId: string, partial: Record<string, unknown>, record = true) => {
    useMeshwick.getState().patchNode(
      node.id,
      (current) => {
        if (!current.model) return current;
        return {
          ...current,
          model: {
            ...current.model,
            materialSlots: current.model.materialSlots.map((slot) =>
              slot.id === slotId
                ? { ...slot, override: mergeMaterial(slot.override ?? material({ color: slot.color }), partial) }
                : slot,
            ),
          },
        };
      },
      record,
    );
  };
  const clear = (slotId: string) => {
    useMeshwick.getState().patchNode(
      node.id,
      (current) => {
        if (!current.model) return current;
        return {
          ...current,
          model: {
            ...current.model,
            materialSlots: current.model.materialSlots.map((slot) =>
              slot.id === slotId ? { id: slot.id, name: slot.name, color: slot.color } : slot,
            ),
          },
        };
      },
      true,
    );
  };
  const endSlider = () => {
    const prev = base.current;
    if (prev && JSON.stringify(prev) !== JSON.stringify(useMeshwick.getState().scene)) useMeshwick.getState().pushPast(prev);
  };
  if (!slots.length) return <p className="muted">This model has no named material slots.</p>;
  return (
    <div className="model-slots">
      <p className="kicker">Material slots</p>
      <p className="muted">Override individual imported materials. Untouched slots keep their original material.</p>
      {slots.map((slot) => {
        const spec = slot.override;
        return (
          <div key={slot.id} className="model-slot">
            <div className="model-slot-head">
              <span className="color-dot" style={{ background: spec?.color ?? slot.color }} aria-hidden="true" />
              <span>{slot.name}</span>
              <em>{spec ? "override" : "original"}</em>
            </div>
            <div className="row-actions">
              <input
                className="model-slot-color"
                type="color"
                aria-label={`${slot.name} color`}
                value={spec?.color ?? slot.color}
                onChange={(event) => patch(slot.id, { color: event.target.value })}
              />
              {spec ? (
                <button type="button" className="text-btn" onClick={() => clear(slot.id)}>
                  Reset
                </button>
              ) : (
                <button type="button" className="btn" onClick={() => patch(slot.id, { color: slot.color })}>
                  Override
                </button>
              )}
            </div>
            {spec && (
              <>
                <Slider
                  label="Metal"
                  value={spec.metalness}
                  onStart={() => {
                    base.current = useMeshwick.getState().scene;
                  }}
                  onChange={(value) => patch(slot.id, { metalness: value }, false)}
                  onEnd={endSlider}
                />
                <Slider
                  label="Rough"
                  value={spec.roughness}
                  onStart={() => {
                    base.current = useMeshwick.getState().scene;
                  }}
                  onChange={(value) => patch(slot.id, { roughness: value }, false)}
                  onEnd={endSlider}
                />
                <Slider
                  label="Opacity"
                  value={spec.opacity}
                  onStart={() => {
                    base.current = useMeshwick.getState().scene;
                  }}
                  onChange={(value) => patch(slot.id, { opacity: Math.max(0.15, value) }, false)}
                  onEnd={endSlider}
                />
                <label className="field">
                  Glow colour
                  <input
                    type="color"
                    value={spec.emissive}
                    onChange={(event) => patch(slot.id, { emissive: event.target.value })}
                  />
                </label>
                <Slider
                  label="Glow intensity"
                  value={spec.emissiveIntensity / 5}
                  onStart={() => {
                    base.current = useMeshwick.getState().scene;
                  }}
                  onChange={(value) => patch(slot.id, { emissiveIntensity: value * 5 }, false)}
                  onEnd={endSlider}
                />
              </>
            )}
          </div>
        );
      })}
    </div>
  );
}

type RepairReport = {
  before: { vertices: number; triangles: number; boundaryEdges: number; nonManifoldEdges: number; degenerateTriangles: number };
  after: { vertices: number; triangles: number; boundaryEdges: number; nonManifoldEdges: number; degenerateTriangles: number };
  weldedVertices: number;
  degenerateFacesRemoved: number;
  duplicateFacesRemoved: number;
  nonManifoldFacesRemoved: number;
  facesFlipped: number;
  smallShellFacesRemoved: number;
  holesFilled: number;
  holesLeftOpen: number;
  watertight: boolean;
};

type SilhouetteSummary = {
  verdict: string;
  primitiveScore: number;
  flags: { kind: string; detail: string }[];
};

type CheckReport = {
  pass: boolean;
  checks: { id: string; label: string; pass: boolean; detail: string }[];
  stats: {
    vertices: number;
    triangles: number;
    volume: number | null;
    surfaceArea: number | null;
    components: number;
    genus: number | null;
    minWall: number | null;
    watertight: boolean;
  };
  issues: { kind: string; count: number; detail: string }[];
};

function CheckPanel({ node }: { node: SceneNode }) {
  const [maxTris, setMaxTris] = useState(8000);
  const [minWallMm, setMinWallMm] = useState(0);
  const [toleranceMm, setToleranceMm] = useState(10);
  const [watertight, setWatertight] = useState(true);
  const [ground, setGround] = useState(false);
  const [report, setReport] = useState<CheckReport | null>(null);
  const [note, setNote] = useState("");
  const [repair, setRepair] = useState<RepairReport | null>(null);
  const [repairNote, setRepairNote] = useState("");
  const [dropRig, setDropRig] = useState(false);
  const [silhouette, setSilhouette] = useState<SilhouetteSummary | null>(null);
  const [silhouetteNote, setSilhouetteNote] = useState("");
  const rigged = useMeshwick((state) => state.scene.rigs.some((rig) => rig.nodeId === node.id));
  const run = () => {
    const result = applyTool(useMeshwick.getState().scene, "meshwick_check", {
      id: node.id,
      maxTriangles: maxTris > 0 ? maxTris : undefined,
      minWall: minWallMm > 0 ? minWallMm / 1000 : undefined,
      tolerance: toleranceMm / 1000,
      watertight,
      ground,
    });
    if (result.ok === false) {
      setReport(null);
      setNote(result.note);
      return;
    }
    try {
      setReport(JSON.parse(result.note) as CheckReport);
      setNote("");
    } catch {
      setReport(null);
      setNote(result.note);
    }
  };
  const repairMesh = () => {
    const result = applyTool(useMeshwick.getState().scene, "meshwick_repair", {
      id: node.id,
      ...(rigged ? { dropRig } : {}),
    });
    if (result.ok === false) {
      setRepair(null);
      setRepairNote(result.note);
      return;
    }
    useMeshwick.getState().commit(result.scene, node.id);
    try {
      setRepair(JSON.parse(result.note) as RepairReport);
      setRepairNote("");
    } catch {
      setRepair(null);
      setRepairNote(result.note);
    }
  };
  const analyzeSilhouette = () => {
    const result = applyTool(useMeshwick.getState().scene, "meshwick_silhouette", { id: node.id, bins: 16 });
    if (result.ok === false) {
      setSilhouette(null);
      setSilhouetteNote(result.note);
      return;
    }
    try {
      setSilhouette(JSON.parse(result.note) as SilhouetteSummary);
      setSilhouetteNote("");
    } catch {
      setSilhouette(null);
      setSilhouetteNote(result.note);
    }
  };
  return (
    <div className="bake-panel check-panel">
      <div className="timeline-head">
        <p className="kicker">Check</p>
        {report && <span className="timeline-meta">{report.pass ? "Passed" : "Failed"}</span>}
      </div>
      <div className="check-grid">
        <label className="field">
          Max tris
          <input type="number" min={0} step={100} value={maxTris} onChange={(event) => setMaxTris(Number(event.target.value))} />
        </label>
        <label className="field">
          Min wall mm
          <input type="number" min={0} step={0.5} value={minWallMm} onChange={(event) => setMinWallMm(Number(event.target.value))} />
        </label>
        <label className="field">
          Tolerance mm
          <input type="number" min={0} step={1} value={toleranceMm} onChange={(event) => setToleranceMm(Number(event.target.value))} />
        </label>
        <label className="check-toggle">
          <input type="checkbox" checked={watertight} onChange={(event) => setWatertight(event.target.checked)} />
          Watertight
        </label>
        <label className="check-toggle">
          <input type="checkbox" checked={ground} onChange={(event) => setGround(event.target.checked)} />
          On ground
        </label>
      </div>
      <div className="row-actions">
        <button type="button" className="btn" onClick={run}>Run check</button>
        <button type="button" className="btn" onClick={repairMesh}>Repair mesh</button>
        <button type="button" className="btn" onClick={analyzeSilhouette}>Silhouette</button>
      </div>
      {rigged && (
        <label className="check-toggle">
          <input type="checkbox" checked={dropRig} onChange={(event) => setDropRig(event.target.checked)} />
          Repair drops the rig
        </label>
      )}
      {note && <p className="muted warn">{note}</p>}
      {repairNote && <p className="muted warn">{repairNote}</p>}
      {repair && (
        <p className="muted">
          Repaired: {repair.weldedVertices} welded ·{" "}
          {repair.degenerateFacesRemoved + repair.duplicateFacesRemoved + repair.nonManifoldFacesRemoved} faces dropped ·{" "}
          {repair.holesFilled} holes filled{repair.holesLeftOpen ? ` · ${repair.holesLeftOpen} left open` : ""} ·{" "}
          {repair.after.triangles.toLocaleString()} tris{repair.watertight ? " · watertight" : ""}
        </p>
      )}
      {silhouetteNote && <p className="muted warn">{silhouetteNote}</p>}
      {silhouette && (
        <p className="muted">
          {silhouette.verdict} · primitive score {Math.round(silhouette.primitiveScore * 100)}%
          {silhouette.flags.length
            ? ` · ${silhouette.flags.length} flag${silhouette.flags.length === 1 ? "" : "s"}`
            : " · no flags"}
        </p>
      )}
      {report && (
        <>
          <p className="muted">
            {report.stats.vertices.toLocaleString()} verts · {report.stats.triangles.toLocaleString()} tris ·{" "}
            area {report.stats.surfaceArea?.toFixed(2) ?? "—"} · volume {report.stats.volume?.toFixed(2) ?? "—"} ·{" "}
            genus {report.stats.genus ?? "—"} · {report.stats.components} component{report.stats.components === 1 ? "" : "s"} ·{" "}
            wall {report.stats.minWall == null ? "—" : `${(report.stats.minWall * 1000).toFixed(1)} mm`}
            {report.stats.watertight ? " · watertight" : " · open"}
          </p>
          <ul className="check-report">
            {report.checks.map((check) => (
              <li key={check.id}>
                <span className={check.pass ? "" : "warn"}>{check.pass ? "Pass" : "Fail"}</span>
                <span>
                  <strong>{check.label}</strong> {check.detail}
                </span>
              </li>
            ))}
            {report.issues.map((issue) => (
              <li key={issue.kind}>
                <span className="warn">{issue.count}</span>
                <span>
                  <strong>{issue.kind}</strong> {issue.detail}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

function SculptPanel({ node }: { node: SceneNode }) {
  const [amount, setAmount] = useState(0.03);
  const [note, setNote] = useState("");
  const maskInput = useRef<HTMLInputElement>(null);
  const tris = node.mesh ? node.mesh.indices.length / 3 : 0;
  const run = (op: string, extra: Record<string, unknown> = {}) => {
    const result = applyTool(useMeshwick.getState().scene, "meshwick_sculpt", { id: node.id, op, ...extra });
    if (result.ok !== false) useMeshwick.getState().commit(result.scene, node.id);
    setNote(result.note);
  };
  const clearMask = () => {
    const result = applyTool(useMeshwick.getState().scene, "meshwick_image_mask", { id: node.id, clear: true });
    if (result.ok !== false) useMeshwick.getState().commit(result.scene, node.id);
    setNote(result.note);
  };
  const pinFromPng = (file: File) => {
    if (file.type !== "image/png") {
      setNote("Choose a PNG with transparency for the sculpt mask.");
      return;
    }
    if (file.size > 2_000_000) {
      setNote(`That PNG is ${(file.size / 1024 / 1024).toFixed(1)} MB. The limit is 2 MB.`);
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const result = applyTool(useMeshwick.getState().scene, "meshwick_image_mask", { id: node.id, image: String(reader.result) });
      if (result.ok !== false) useMeshwick.getState().commit(result.scene, node.id);
      setNote(result.note);
    };
    reader.onerror = () => setNote("Could not read that PNG.");
    reader.readAsDataURL(file);
  };
  const fracture = (tool: string, extra: Record<string, unknown> = {}) => {
    const result = applyTool(useMeshwick.getState().scene, tool, { id: node.id, ...extra });
    if (result.ok !== false) useMeshwick.getState().commit(result.scene, null);
    setNote(result.note);
  };
  return (
    <>
      <p className="kicker">SCULPT</p>
      <div className="row-actions">
        <button type="button" className="btn" onClick={() => run("subdivide", { levels: 1 })}>Subdivide</button>
        <button type="button" className="btn" onClick={() => run("smooth", { iterations: 2 })}>Smooth</button>
      </div>
      <label className="field">
        Inflate {(amount * 100).toFixed(1)} cm
        <input
          type="range"
          min={-0.08}
          max={0.08}
          step={0.005}
          value={amount}
          onChange={(event) => setAmount(Number(event.target.value))}
        />
      </label>
      <div className="row-actions">
        <button type="button" className="btn" onClick={() => run("inflate", { amount })}>Inflate</button>
        <button type="button" className="btn" onClick={() => run("inflate", { amount: -Math.abs(amount) })}>Deflate</button>
      </div>
      <div className="row-actions">
        <button type="button" className="btn" onClick={() => run("bend", { amount: 25 })}>Bend</button>
        <button type="button" className="btn" onClick={() => run("taper", { amount: -0.25 })}>Taper</button>
        <button type="button" className="btn" onClick={() => run("twist", { amount: 30 })}>Twist</button>
      </div>
      <div className="row-actions">
        <button type="button" className="btn" onClick={() => run("spherify", { amount: 0.35 })}>Spherify</button>
        <button type="button" className="btn" onClick={() => run("crumple", { amount: 0.02 })}>Crumple</button>
      </div>
      <div className="row-actions">
        <button type="button" className="btn" onClick={() => run("melt", { amount: 0.18 })}>Melt</button>
        <button type="button" className="btn" onClick={() => run("melt", { amount: 0.18, resolidify: true })}>Melt + seal</button>
        <button type="button" className="btn" onClick={() => run("hammer", { amount: 0.12 })}>Hammer</button>
        <button type="button" className="btn" onClick={() => run("hammer", { amount: 0.12, spray: 6 })}>Hammer + shards</button>
        <button type="button" className="btn" onClick={() => run("decimate", { ratio: 0.5 })}>Halve</button>
        <button type="button" className="btn" onClick={() => run("solidify", { amount: 0.03 })}>Solidify</button>
        <button type="button" className="btn" onClick={() => run("flatten", { amount: 0.6, axis: "y" })}>Flatten</button>
      </div>
      <div className="row-actions">
        <button type="button" className="btn" onClick={() => maskInput.current?.click()}>Pin from PNG</button>
        <button type="button" className="btn" onClick={clearMask}>Clear mask</button>
        <input
          ref={maskInput}
          type="file"
          accept="image/png"
          hidden
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) pinFromPng(file);
            event.target.value = "";
          }}
        />
      </div>
      <div className="row-actions">
        <button type="button" className="btn" onClick={() => fracture("meshwick_cut", { axis: "y" })}>Cut Y</button>
        <button type="button" className="btn" onClick={() => fracture("meshwick_shatter", { pieces: 6, style: "radial", spread: 0.08, spin: 18, settle: true })}>Shatter</button>
        <button type="button" className="btn" onClick={() => fracture("meshwick_explode", { mode: "islands", distance: 0.2 })}>Explode</button>
      </div>
      <p className="muted">{tris.toLocaleString()} tris · {note || "Edits this mesh in place. Undo restores the previous shape."}</p>
    </>
  );
}

function PrimitiveGeometryPanel({ node }: { node: SceneNode }) {
  const defaults = defaultParams(node.shape as Primitive, 1);
  const keys = PRIMITIVE_PARAM_KEYS[node.shape as Primitive] ?? [];
  if (!keys.length) return null;
  const setDimension = (key: string, raw: string) => {
    if (raw === "") return;
    const value = Number(raw);
    if (!Number.isFinite(value)) return;
    useMeshwick.getState().patchNode(node.id, (current) => {
      const params = { ...current.params, [key]: Math.min(PRIMITIVE_MAX, Math.max(PRIMITIVE_MIN, value)) };
      if (current.shape === "ring") params.inner = Math.min(params.inner ?? 0.3, (params.radius ?? 0.45) * 0.95);
      return { ...current, params };
    }, true);
  };
  return (
    <fieldset className="vecs">
      <legend>Geometry</legend>
      {keys.map((key) => (
        <label key={key}>
          {PRIMITIVE_PARAM_LABELS[key] ?? key}
          <input
            type="number"
            min={PRIMITIVE_MIN}
            max={PRIMITIVE_MAX}
            step={0.05}
            value={Number((node.params[key] ?? defaults[key] ?? 0.5).toFixed(3))}
            onChange={(event) => setDimension(key, event.target.value)}
          />
        </label>
      ))}
    </fieldset>
  );
}

type ProfileTarget = { group: "outline" | "hole"; hole: number; index: number };

function profileDraft(node: SceneNode): SceneProfile {
  if (node.profile) return node.profile;
  return baseProfile(node.kind === "extrude" ? "extrude" : "lathe", node.shape);
}

function profilePath(points: ProfilePoint[]): string {
  return points.map(([x, y], index) => `${index === 0 ? "M" : "L"}${x.toFixed(3)} ${(-y).toFixed(3)}`).join(" ") + " Z";
}

function ProfilePanel({ node }: { node: SceneNode }) {
  const kind: "lathe" | "extrude" = node.kind === "extrude" ? "extrude" : "lathe";
  const draft = profileDraft(node);
  const holes = draft.holes ?? [];
  const [target, setTarget] = useState<ProfileTarget | null>(null);
  const drag = useRef<ProfileTarget | null>(null);
  const frame = useRef<{ minX: number; maxX: number; minY: number; maxY: number } | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  const mirrored = kind === "lathe" ? [...draft.points, ...draft.points.map(([x, y]) => [-x, y] as ProfilePoint)] : draft.points;
  const shown = [...mirrored, ...holes.flat()];
  const xs = shown.map(([x]) => x);
  const ys = shown.map(([, y]) => y);
  const span = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  const pad = Math.max(0.12, span * 0.12);
  const minX = Math.min(...xs) - pad;
  const maxX = Math.max(...xs) + pad;
  const minY = Math.min(...ys, 0) - pad;
  const maxY = Math.max(...ys, 0) + pad;
  const live = { minX, maxX, minY, maxY };
  // Freeze the view during a drag; a live domain would rescale the pad under the cursor.
  const view = drag.current && frame.current ? frame.current : live;
  const width = Math.max(0.6, view.maxX - view.minX);
  const height = Math.max(0.6, view.maxY - view.minY);
  const handle = Math.max(width, height) * 0.02;

  const apply = (next: SceneProfile, record: boolean) =>
    useMeshwick.getState().patchNode(node.id, (current) => ({ ...current, profile: next }), record);

  const setPoint = (id: ProfileTarget, point: ProfilePoint) => {
    useMeshwick.getState().patchNode(node.id, (current) => {
      const base = profileDraft(current);
      const next: SceneProfile = { ...base, points: base.points.map((item) => [...item] as ProfilePoint) };
      if (id.group === "outline") {
        next.points[id.index] = point;
      } else if (next.holes?.[id.hole]) {
        next.holes = next.holes.map((hole, h) => (h === id.hole ? hole.map((item, i) => (i === id.index ? point : item)) : hole));
      }
      return { ...current, profile: next };
    }, false);
  };

  const toPoint = (event: ReactPointerEvent<SVGSVGElement>): ProfilePoint | null => {
    const svg = svgRef.current;
    const ctm = svg?.getScreenCTM();
    if (!svg || !ctm) return null;
    const cursor = svg.createSVGPoint();
    cursor.x = event.clientX;
    cursor.y = event.clientY;
    const local = cursor.matrixTransform(ctm.inverse());
    const low = kind === "lathe" ? 0 : -PROFILE_SPAN;
    const x = Math.min(PROFILE_SPAN, Math.max(low, local.x));
    const y = Math.min(PROFILE_SPAN, Math.max(low, -local.y));
    return [Math.round(x * 1000) / 1000, Math.round(y * 1000) / 1000];
  };

  const beginDrag = (event: ReactPointerEvent<SVGCircleElement>, id: ProfileTarget) => {
    event.stopPropagation();
    event.preventDefault();
    useMeshwick.getState().pushPast(useMeshwick.getState().scene);
    frame.current = live;
    drag.current = id;
    setTarget(id);
    svgRef.current?.setPointerCapture(event.pointerId);
  };

  /** Insert after the selected point, or append when nothing in that outline is selected. */
  const insertPoint = (point: ProfilePoint | null, group: "outline" | "hole", record: boolean): ProfileTarget => {
    let inserted: ProfileTarget = { group: "outline", hole: 0, index: draft.points.length };
    useMeshwick.getState().patchNode(node.id, (current) => {
      const base = profileDraft(current);
      const next: SceneProfile = { ...base, points: base.points.map((item) => [...item] as ProfilePoint) };
      if (group === "hole" && base.holes?.length) {
        const holeIndex = Math.min(target?.group === "hole" ? target.hole : 0, base.holes.length - 1);
        const hole = base.holes[holeIndex].map((item) => [...item] as ProfilePoint);
        const at = target?.group === "hole" && target.hole === holeIndex ? Math.min(hole.length, target.index + 1) : hole.length;
        const from = hole[Math.max(0, at - 1)] ?? hole[0];
        const to = hole[at % hole.length] ?? from;
        hole.splice(at, 0, point ?? ([(from[0] + to[0]) / 2, (from[1] + to[1]) / 2] as ProfilePoint));
        next.holes = base.holes.map((item, index) => (index === holeIndex ? hole : item));
        inserted = { group: "hole", hole: holeIndex, index: at };
      } else {
        const at = target?.group === "outline" ? Math.min(next.points.length, target.index + 1) : next.points.length;
        const from = next.points[Math.max(0, at - 1)] ?? next.points[0];
        const to = next.points[at % next.points.length] ?? from;
        next.points.splice(at, 0, point ?? ([(from[0] + to[0]) / 2, (from[1] + to[1]) / 2] as ProfilePoint));
        inserted = { group: "outline", hole: 0, index: at };
      }
      return { ...current, profile: next };
    }, record);
    setTarget(inserted);
    return inserted;
  };

  const activatePad = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (drag.current) return;
    const point = toPoint(event);
    if (!point) return;
    useMeshwick.getState().pushPast(useMeshwick.getState().scene);
    frame.current = live;
    const inserted = insertPoint(point, target?.group === "hole" ? "hole" : "outline", false);
    drag.current = inserted;
    setTarget(inserted);
    svgRef.current?.setPointerCapture(event.pointerId);
  };

  const removePoint = () => {
    if (!target) return;
    const list = target.group === "outline" ? draft.points : holes[target.hole];
    const floor = target.group === "outline" ? PROFILE_POINTS_MIN : PROFILE_POINTS_MIN + 1;
    if (!list || list.length <= floor) return;
    const next: SceneProfile = { ...draft, points: draft.points.map((item) => [...item] as ProfilePoint) };
    if (target.group === "outline") next.points.splice(target.index, 1);
    else next.holes = holes.map((hole, h) => (h === target.hole ? hole.filter((_, index) => index !== target.index) : hole));
    apply(next, true);
    setTarget(null);
  };

  const addHole = () => {
    if (holes.length >= PROFILE_HOLES_MAX) return;
    const xsOnly = draft.points.map(([x]) => x);
    const ysOnly = draft.points.map(([, y]) => y);
    const cx = (Math.min(...xsOnly) + Math.max(...xsOnly)) / 2;
    const cy = (Math.min(...ysOnly) + Math.max(...ysOnly)) / 2;
    const size = Math.max(0.05, Math.min(Math.max(...xsOnly) - Math.min(...xsOnly), Math.max(...ysOnly) - Math.min(...ysOnly)) * 0.18);
    const hole: ProfilePoint[] = [
      [cx - size, cy - size * 0.6],
      [cx + size, cy - size * 0.6],
      [cx + size, cy + size * 0.6],
      [cx - size, cy + size * 0.6],
    ];
    apply({ ...draft, holes: [...holes, hole] }, true);
    setTarget({ group: "hole", hole: holes.length, index: 0 });
  };

  const removeHole = () => {
    if (target?.group !== "hole" || !holes.length) return;
    const next = holes.filter((_, index) => index !== target.hole);
    apply({ ...draft, holes: next.length ? next : undefined }, true);
    setTarget(null);
  };

  const setNumber = (key: "segments" | "depth" | "bevel", raw: string) => {
    if (raw === "") return;
    const value = Number(raw);
    if (!Number.isFinite(value)) return;
    if (key === "segments") {
      apply({ ...draft, segments: Math.min(PROFILE_SEGMENTS_MAX, Math.max(PROFILE_SEGMENTS_MIN, Math.round(value))) }, true);
    } else if (key === "depth") {
      apply({ ...draft, depth: Math.min(PROFILE_DEPTH_MAX, Math.max(PROFILE_DEPTH_MIN, value)) }, true);
    } else {
      apply({ ...draft, bevel: Math.min(PROFILE_BEVEL_MAX, Math.max(0, value)) }, true);
    }
  };

  const reset = () => {
    useMeshwick.getState().patchNode(node.id, (current) => {
      const next = { ...current };
      delete next.profile;
      return next;
    }, true);
    setTarget(null);
  };

  const applyAsNew = () => {
    const result = applyTool(useMeshwick.getState().scene, "meshwick_set_profile", {
      kind,
      preset: node.shape,
      points: draft.points,
      holes: kind === "extrude" ? holes : undefined,
      depth: kind === "extrude" ? draft.depth : undefined,
      bevel: kind === "extrude" ? draft.bevel : undefined,
      segments: draft.segments,
      name: node.name + " sketch",
      position: [node.position[0] + 1.2, node.position[1], node.position[2]],
      rotation: node.rotation,
      scale: node.scale,
      material: node.material,
    });
    if (result.ok === false) return;
    useMeshwick.getState().commit(result.scene, result.scene.nodes.at(-1)?.id ?? null);
  };

  const active = (id: ProfileTarget) =>
    Boolean(target && target.group === id.group && target.index === id.index && (id.group === "outline" || target.hole === id.hole));
  const outline = kind === "lathe"
    ? [...draft.points, ...[...draft.points].reverse().map(([x, y]) => [-x, y] as ProfilePoint)]
    : draft.points;
  const d = kind === "lathe" ? profilePath(outline) : [profilePath(draft.points), ...holes.map((hole) => profilePath(hole))].join(" ");
  const segments = draft.segments ?? (kind === "lathe" ? 20 : 6);

  return (
    <fieldset className="profile-field">
      <legend>Profile sketch</legend>
      <div className="profile-pad">
        <svg
          ref={svgRef}
          viewBox={`${view.minX.toFixed(3)} ${(-view.maxY).toFixed(3)} ${width.toFixed(3)} ${height.toFixed(3)}`}
          preserveAspectRatio="xMidYMid meet"
          onPointerDown={activatePad}
          onPointerMove={(event) => {
            const id = drag.current;
            if (!id) return;
            const point = toPoint(event);
            if (point) setPoint(id, point);
          }}
          onPointerUp={() => { drag.current = null; }}
          onPointerCancel={() => { drag.current = null; }}
        >
          {Array.from({ length: 7 }, (_, index) => {
            const x = view.minX + (width * index) / 6;
            return <line key={`gx${index}`} x1={x} y1={-view.maxY} x2={x} y2={-view.minY} />;
          })}
          {Array.from({ length: 5 }, (_, index) => {
            const y = view.minY + (height * index) / 4;
            return <line key={`gy${index}`} x1={view.minX} y1={-y} x2={view.maxX} y2={-y} />;
          })}
          <path className="profile-fill" d={d} fillRule={kind === "extrude" ? "evenodd" : "nonzero"} />
          {kind === "lathe" && <line className="profile-axis" x1={0} y1={-view.maxY} x2={0} y2={-view.minY} />}
          {draft.points.map(([x, y], index) => (
            <circle
              key={`outline-${index}`}
              className={active({ group: "outline", hole: 0, index }) ? "profile-handle is-on" : "profile-handle"}
              cx={x}
              cy={-y}
              r={handle}
              onPointerDown={(event) => beginDrag(event, { group: "outline", hole: 0, index })}
            />
          ))}
          {holes.flatMap((hole, h) =>
            hole.map(([x, y], index) => (
              <circle
                key={`hole-${h}-${index}`}
                className={active({ group: "hole", hole: h, index }) ? "profile-handle is-on" : "profile-handle"}
                cx={x}
                cy={-y}
                r={handle}
                onPointerDown={(event) => beginDrag(event, { group: "hole", hole: h, index })}
              />
            )),
          )}
        </svg>
      </div>
      <div className="profile-head">
        <span>{draft.points.length} points{holes.length ? ` · ${holes.length} hole${holes.length === 1 ? "" : "s"}` : ""}</span>
        <button type="button" className="text-btn" onClick={reset}>Reset to {node.shape}</button>
      </div>
      <div className="profile-tools">
        <button type="button" className="btn" onClick={() => insertPoint(null, target?.group === "hole" ? "hole" : "outline", true)} disabled={draft.points.length >= PROFILE_POINTS_MAX}>
          + Point
        </button>
        <button type="button" className="btn" onClick={removePoint} disabled={!target}>− Point</button>
        {kind === "extrude" && (
          <>
            <button type="button" className="btn" onClick={addHole} disabled={holes.length >= PROFILE_HOLES_MAX}>+ Hole</button>
            <button type="button" className="btn" onClick={removeHole} disabled={target?.group !== "hole"}>− Hole</button>
          </>
        )}
        <button type="button" className="btn" onClick={applyAsNew}>Apply as new</button>
      </div>
      <div className="profile-numbers">
        <label>
          Segments
          <input type="number" min={PROFILE_SEGMENTS_MIN} max={PROFILE_SEGMENTS_MAX} step={1} value={segments} onChange={(event) => setNumber("segments", event.target.value)} />
        </label>
        {kind === "extrude" && (
          <label>
            Depth
            <input type="number" min={PROFILE_DEPTH_MIN} max={PROFILE_DEPTH_MAX} step={0.01} value={Number((draft.depth ?? 0.4).toFixed(3))} onChange={(event) => setNumber("depth", event.target.value)} />
          </label>
        )}
        {kind === "extrude" && (
          <label>
            Bevel
            <input type="number" min={0} max={PROFILE_BEVEL_MAX} step={0.005} value={Number((draft.bevel ?? 0.025).toFixed(3))} onChange={(event) => setNumber("bevel", event.target.value)} />
          </label>
        )}
      </div>
      <p className="muted">
        Click the pad to add a point, drag handles to shape it.
        {kind === "lathe" ? " Horizontal is radius, vertical is height." : " Points are x/y; holes fill as cut-outs."}
      </p>
    </fieldset>
  );
}

function TextureLabPanel({ node }: { node: SceneNode }) {
  const [maps, setMaps] = useState<TextureLabResult | null>(null);
  const [busy, setBusy] = useState(false);
  async function bake() {
    setBusy(true);
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    try {
      setMaps(
        buildTextureLab({
          texture: node.material.texture,
          size: 128,
          roughness: node.material.roughness,
          metalness: node.material.metalness,
          color: node.material.color,
          accent: node.material.accent,
        }),
      );
    } finally {
      setBusy(false);
    }
  }
  const apply = (all: boolean) => {
    if (!maps) return;
    useMeshwick.getState().patchNode(
      node.id,
      (current) => ({
        ...current,
        material: mergeMaterial(current.material, {
          image: maps.albedo.image,
          imageName: `lab-${maps.pattern}-albedo.png`,
          color: "#ffffff",
          ...(all
            ? {
                normalImage: maps.normal.image,
                normalName: `lab-${maps.pattern}-normal.png`,
                normalScale: 1,
                metallicRoughnessImage: maps.metallicRoughness.image,
                metallicRoughnessName: `lab-${maps.pattern}-metallicRoughness.png`,
              }
            : {}),
        }),
      }),
      true,
    );
  };
  return (
    <div className="texture-lab">
      <div className="row-actions">
        <button type="button" className="btn" onClick={bake} disabled={busy}>
          {busy ? "Baking maps…" : "Texture Lab"}
        </button>
        {maps && (
          <>
            <button type="button" className="btn" onClick={() => apply(true)}>
              Use all maps
            </button>
            <button type="button" className="text-btn" onClick={() => apply(false)}>
              Albedo only
            </button>
          </>
        )}
      </div>
      {maps && (
        <>
          <div className="lab-maps">
            {(["albedo", "normal", "metallicRoughness"] as const).map((key) => (
              <figure key={key}>
                <img src={maps[key].image} alt={`${maps.pattern} ${key} map`} />
                <figcaption>
                  <span>{key === "metallicRoughness" ? "metal-rough" : key}</span>
                  <a href={maps[key].image} download={`${node.name}-${maps.pattern}-${key}.png`}>PNG</a>
                </figcaption>
              </figure>
            ))}
          </div>
          <p className="muted">{maps.size}px · {maps.pattern} · R occlusion, G roughness, B metalness</p>
        </>
      )}
    </div>
  );
}

function ShadingPanel({ node }: { node: SceneNode }) {
  const mode = node.shading ?? "flat";
  const angle = node.creaseAngle ?? 40;
  const patch = (next: Partial<SceneNode>) =>
    useMeshwick.getState().patchNode(node.id, (current) => ({ ...current, ...next }), true);
  return (
    <fieldset className="vecs shade-panel">
      <legend>Shading</legend>
      <label>
        Mode
        <select value={mode} onChange={(event) => patch({ shading: event.target.value as ShadingMode })}>
          {SHADING_MODES.map((id) => (
            <option key={id} value={id}>
              {id.charAt(0).toUpperCase() + id.slice(1)}
            </option>
          ))}
        </select>
      </label>
      {mode === "creased" && (
        <label>
          Crease angle
          <input
            type="number"
            min={1}
            max={180}
            step={1}
            value={angle}
            onChange={(event) => {
              const value = Number(event.target.value);
              if (Number.isFinite(value)) patch({ creaseAngle: Math.min(180, Math.max(1, value)) });
            }}
          />
        </label>
      )}
      <p className="muted">Flat keeps every face hard; smooth averages all faces at a position; creased only averages faces within the angle.</p>
    </fieldset>
  );
}

function UvPanel({ node }: { node: SceneNode }) {
  const [mode, setMode] = useState<UvMode>("box");
  const [axis, setAxis] = useState<UvAxis>("y");
  const [density, setDensity] = useState(1);
  const [note, setNote] = useState("");
  const mesh = node.mesh ?? (node.kind === "lowpoly" && isLowpoly(node.shape) ? lowpolyMesh(node.shape) : null);
  if (!mesh) return null;
  const apply = () => {
    const result = projectUvs(mesh, { mode, axis, density });
    if ("error" in result) {
      setNote(result.error);
      return;
    }
    useMeshwick.getState().patchNode(
      node.id,
      (current) => ({ ...current, shape: "custom", params: {}, mesh: { ...mesh, uvs: result.uvs } }),
      true,
    );
    setNote(`${(result.uvs.length / 2).toLocaleString()} corners${result.charts ? ` · ${result.charts} charts` : " · world-space"}`);
  };
  return (
    <fieldset className="vecs uv-panel">
      <legend>UV projection</legend>
      <label>
        Mode
        <select value={mode} onChange={(event) => setMode(event.target.value as UvMode)}>
          {UV_MODES.map((id) => (
            <option key={id} value={id}>
              {id.charAt(0).toUpperCase() + id.slice(1)}
            </option>
          ))}
        </select>
      </label>
      {mode === "planar" ? (
        <label>
          Axis
          <select value={axis} onChange={(event) => setAxis(event.target.value as UvAxis)}>
            {(["x", "y", "z"] as const).map((id) => (
              <option key={id} value={id}>{id.toUpperCase()}</option>
            ))}
          </select>
        </label>
      ) : (
        <label>
          Density
          <input
            type="number"
            min={0.05}
            max={20}
            step={0.1}
            value={density}
            onChange={(event) => setDensity(Math.min(20, Math.max(0.05, Number(event.target.value) || 1)))}
          />
        </label>
      )}
      <button type="button" className="btn" onClick={apply}>
        Project UVs
      </button>
      <p className="muted">
        {note || (mode === "atlas" ? "Packs six normal charts into a padded page." : "World-space tiles; density is tiles per meter.")}
      </p>
    </fieldset>
  );
}

function Inspector({ node }: { node: SceneNode }) {
  const scene = useMeshwick((state) => state.scene);
  const pivotPick = useMeshwick((state) => state.pivotPick);
  const setPivotPick = useMeshwick((state) => state.setPivotPick);
  const group = nodeGroup(scene.groups, node.id);
  const groupIds = group ? groupNodeIds(scene.groups, group.id) : [];
  const lodInfo = findLodForNode(scene.lods, node.id);
  const rig = scene.rigs.find((item) => item.nodeId === node.id);
  const base = useRef<ReturnType<typeof useMeshwick.getState>["scene"] | null>(null);
  const [imageError, setImageError] = useState("");
  const [bakeBusy, setBakeBusy] = useState(false);
  const [bakeNote, setBakeNote] = useState<{ text: string; error: boolean } | null>(null);
  const imageRef = useRef<HTMLInputElement>(null);
  const pbrRef = useRef<HTMLInputElement>(null);
  const [pbrNote, setPbrNote] = useState("");
  const patchMaterial = (patch: Partial<MaterialSpec>) =>
    useMeshwick.getState().patchNode(node.id, (current) => ({ ...current, material: mergeMaterial(current.material, patch) }), true);
  async function importImage(file: File) {
    setImageError("");
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
      setImageError("Choose a PNG, JPEG, or WebP image.");
      return;
    }
    if (file.size > 2_000_000) {
      setImageError("That image is " + (file.size / 1024 / 1024).toFixed(1) + " MB. The limit is 2 MB.");
      return;
    }
    try {
      const url = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          if (typeof reader.result === "string") resolve(reader.result);
          else reject(new Error("Could not read that image."));
        };
        reader.onerror = () => reject(new Error("Could not read that image."));
        reader.readAsDataURL(file);
      });
      if (url.length > MAX_IMAGE_SOURCE) {
        setImageError("That image is too large once encoded. Try a smaller file.");
        return;
      }
      patchMaterial({ image: url, imageName: file.name });
    } catch (error) {
      setImageError(error instanceof Error ? error.message : "Could not read that image.");
    }
  }
  async function applyPhotoPbr(file: File) {
    setImageError("");
    setPbrNote("");
    if (file.type !== "image/png") {
      setImageError("Photo to PBR reads PNG files.");
      return;
    }
    if (file.size > 4_000_000) {
      setImageError(`That photo is ${(file.size / 1024 / 1024).toFixed(1)} MB. The limit is 4 MB.`);
      return;
    }
    try {
      const url = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          if (typeof reader.result === "string") resolve(reader.result);
          else reject(new Error("Could not read that photo."));
        };
        reader.onerror = () => reject(new Error("Could not read that photo."));
        reader.readAsDataURL(file);
      });
      const result = applyTool(useMeshwick.getState().scene, "meshwick_material_from_image", {
        id: node.id,
        image: url,
        size: 512,
        apply: true,
      });
      if (result.ok === false) {
        setImageError(result.note);
        return;
      }
      useMeshwick.getState().commit(result.scene, node.id);
      setPbrNote("Albedo, normal, and metal-rough maps applied from the photo.");
    } catch (error) {
      setImageError(error instanceof Error ? error.message : "Could not read that photo.");
    }
  }
  async function bakeTexture() {
    setBakeBusy(true);
    setBakeNote(null);
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    try {
      const result = bakeNodeTexture(useMeshwick.getState().scene, node.id);
      patchMaterial({
        image: result.image,
        imageName: result.imageName,
        color: "#ffffff",
        texture: "none",
        shader: "lit",
        metalness: 0.04,
        roughness: 0.82,
        emissive: "#000000",
        emissiveIntensity: 0,
        uvScale: [1, 1],
        uvOffset: [0, 0],
        uvRotation: 0,
      });
      setBakeNote({
        text: `Baked ${result.width}px albedo from ${result.meshes} mesh${result.meshes === 1 ? "" : "es"} · ${result.triangles.toLocaleString()} tris.`,
        error: false,
      });
    } catch (error) {
      setBakeNote({ text: error instanceof Error ? error.message : "Could not bake this material.", error: true });
    } finally {
      setBakeBusy(false);
    }
  }
  const setVec = (key: "position" | "rotation" | "scale", axis: 0 | 1 | 2, value: number, record: boolean) => {
    useMeshwick.getState().patchNode(node.id, (current) => ({ ...current, [key]: patchVec(current[key], axis, value) }), record);
  };
  const setPivot = (pivot: Vec3) => {
    const current = useMeshwick.getState().scene.nodes.find((item) => item.id === node.id);
    if (!current) return;
    const next = withPivot(current, pivot);
    useMeshwick.getState().patchNode(node.id, () => next, true);
  };
  return (
    <div className="inspector">
      <label className="field">
        Name
        <input
          value={node.name}
          onChange={(event) => useMeshwick.getState().patchNode(node.id, (current) => ({ ...current, name: event.target.value.slice(0, 48) }), false)}
        />
      </label>
      {group && (
        <button type="button" className="btn" onClick={() => useMeshwick.getState().selectMany(groupIds)}>
          <Layers /> Select {group.name} ({groupIds.length})
        </button>
      )}
      {lodInfo && <LodPanel lod={lodInfo.lod} nodeId={node.id} />}
      {!lodInfo && !rig && (node.mesh || node.kind === "lowpoly") ? <AutoLodPanel node={node} /> : null}
      <RigPanel node={node} rig={rig} />
      {node.mesh || node.kind === "lowpoly" ? <SculptPanel node={node} /> : null}
      {node.kind === "lowpoly" ? <ShadingPanel node={node} /> : null}
      {node.mesh || node.kind === "lowpoly" ? <UvPanel node={node} /> : null}
      {node.mesh ? <CheckPanel node={node} /> : null}
      <VecFields label="Position" value={node.position} onChange={(axis, value) => setVec("position", axis, value, true)} />
      <VecFields label="Rotation" value={node.rotation} onChange={(axis, value) => setVec("rotation", axis, value, true)} />
      <VecFields label="Scale" value={node.scale} step={0.05} onChange={(axis, value) => setVec("scale", axis, value, true)} />
      <VecFields
        label="Pivot (local)"
        value={node.pivot}
        step={0.05}
        onChange={(axis, value) => {
          if (!Number.isFinite(value)) return;
          const next = [...node.pivot] as Vec3;
          next[axis] = value;
          setPivot(next);
        }}
      />
      {node.kind === "primitive" && <PrimitiveGeometryPanel node={node} />}
      {(node.kind === "lathe" || node.kind === "extrude") && <ProfilePanel node={node} />}
      <div className="row-actions">
        <button type="button" className={pivotPick ? "btn btn-primary" : "btn"} onClick={() => setPivotPick(!pivotPick)}>
          <Crosshair /> {pivotPick ? "Click the mesh…" : "Pick pivot"}
        </button>
        <button type="button" className="btn" onClick={() => setPivot([0, 0, 0])}>Base pivot</button>
        <button type="button" className="btn" onClick={() => {
          const box = localBox(node);
          setPivot([
            (box.min[0] + box.max[0]) / 2,
            (box.min[1] + box.max[1]) / 2,
            (box.min[2] + box.max[2]) / 2,
          ]);
        }}>Center pivot</button>
      </div>
      <p className="muted">Rotation and scale turn around the pivot. Pick pivot snaps it to a clicked point; the mesh stays in place.</p>
      {node.kind === "model" && node.model ? (
        <>
          <div className="model-meta">
            <p><strong>{node.model.name}</strong> · {node.model.format.toUpperCase()}</p>
            <p>{node.model.triangles.toLocaleString()} tris · {node.model.size.map((n) => n.toFixed(2)).join(" × ")} m</p>
            <p className="muted">
              {node.model.materialSlots.length} material slot{node.model.materialSlots.length === 1 ? "" : "s"}. Animation
              playback is not enabled yet.
            </p>
          </div>
          <ModelMaterialSlots node={node} />
        </>
      ) : (
        <>
          <label className="field">
            Color
            <input
              type="color"
              value={node.material.color}
              onChange={(event) => useMeshwick.getState().patchNode(node.id, (current) => ({ ...current, material: mergeMaterial(current.material, { color: event.target.value }) }), true)}
            />
          </label>
          <label className="field">
            Shader
            <select
              value={node.material.shader}
              onChange={(event) =>
                useMeshwick.getState().patchNode(
                  node.id,
                  (current) => ({ ...current, material: mergeMaterial(current.material, { shader: event.target.value as ShaderId }) }),
                  true,
                )
              }
            >
              {SHADERS.map((shader) => (
                <option key={shader.id} value={shader.id}>{shader.label}</option>
              ))}
            </select>
          </label>
          {node.material.shader !== "lit" && (
            <Slider
              label="Shader speed"
              value={node.material.shaderSpeed / 4}
              onStart={() => { base.current = useMeshwick.getState().scene; }}
              onChange={(value) => useMeshwick.getState().patchNode(node.id, (current) => ({ ...current, material: { ...current.material, shaderSpeed: value * 4 } }), false)}
              onEnd={() => {
                const prev = base.current;
                if (prev && JSON.stringify(prev) !== JSON.stringify(useMeshwick.getState().scene)) useMeshwick.getState().pushPast(prev);
              }}
            />
          )}
          <label className="field">
            Texture
            <select
              value={node.material.texture}
              onChange={(event) =>
                useMeshwick.getState().patchNode(
                  node.id,
                  (current) => ({ ...current, material: mergeMaterial(current.material, { texture: event.target.value as TextureKind }) }),
                  true,
                )
              }
            >
              {TEXTURES.map((texture) => (
                <option key={texture} value={texture}>{texture}</option>
              ))}
            </select>
          </label>
          <TextureLabPanel node={node} />
          {(node.material.normalImage || node.material.metallicRoughnessImage) && (
            <div className="image-slot">
              <span className="kicker">PBR maps</span>
              {node.material.normalImage && (
                <div className="image-card">
                  <img src={node.material.normalImage} alt="" />
                  <div>
                    <strong>{node.material.normalName || "Normal map"}</strong>
                    <p className="muted">Tangent-space normal.</p>
                    <label className="map-scale">
                      Strength
                      <input
                        type="number"
                        min={0}
                        max={4}
                        step={0.1}
                        value={node.material.normalScale}
                        onChange={(event) => {
                          if (event.target.value === "") return;
                          const value = Number(event.target.value);
                          if (Number.isFinite(value)) patchMaterial({ normalScale: value });
                        }}
                      />
                    </label>
                  </div>
                  <button
                    type="button"
                    className="text-btn"
                    onClick={() => patchMaterial({ normalImage: "", normalName: "", normalScale: 1 })}
                  >
                    Remove
                  </button>
                </div>
              )}
              {node.material.metallicRoughnessImage && (
                <div className="image-card">
                  <img src={node.material.metallicRoughnessImage} alt="" />
                  <div>
                    <strong>{node.material.metallicRoughnessName || "Metal-rough map"}</strong>
                    <p className="muted">G roughness · B metalness. Replaces the scalar values.</p>
                  </div>
                  <button
                    type="button"
                    className="text-btn"
                    onClick={() => patchMaterial({ metallicRoughnessImage: "", metallicRoughnessName: "" })}
                  >
                    Remove
                  </button>
                </div>
              )}
            </div>
          )}
          <div className="image-slot">
            <span className="kicker">Image texture</span>
            {node.material.image ? (
              <div className="image-card">
                <img src={node.material.image} alt="" />
                <div>
                  <strong>{node.material.imageName || "Imported image"}</strong>
                  <p className="muted">Replaces the base color and tiles on the model UVs.</p>
                </div>
                <button type="button" className="text-btn" onClick={() => patchMaterial({ image: "", imageName: "" })}>
                  Remove
                </button>
              </div>
            ) : (
              <button type="button" className="btn" onClick={() => imageRef.current?.click()}>
                <Upload /> Import image
              </button>
            )}
            <input
              ref={imageRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              hidden
              aria-label="Import image texture"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file) void importImage(file);
              }}
            />
            {imageError && <p className="muted warn">{imageError}</p>}
            <div className="row-actions">
              <button type="button" className="btn" onClick={() => pbrRef.current?.click()}>
                <Sparkles /> Photo to PBR
              </button>
            </div>
            <input
              ref={pbrRef}
              type="file"
              accept="image/png"
              hidden
              aria-label="Photo to PBR material"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file) void applyPhotoPbr(file);
              }}
            />
            {pbrNote && <p className="muted">{pbrNote}</p>}
            {node.material.image && (
              <>
                <div className="uv-row">
                  <label>
                    Tiling U
                    <input
                      type="number"
                      min={0.1}
                      max={16}
                      step={0.1}
                      value={node.material.uvScale[0]}
                      onChange={(event) => {
                        if (event.target.value === "") return;
                        const value = Number(event.target.value);
                        if (Number.isFinite(value)) patchMaterial({ uvScale: [value, node.material.uvScale[1]] });
                      }}
                    />
                  </label>
                  <label>
                    Tiling V
                    <input
                      type="number"
                      min={0.1}
                      max={16}
                      step={0.1}
                      value={node.material.uvScale[1]}
                      onChange={(event) => {
                        if (event.target.value === "") return;
                        const value = Number(event.target.value);
                        if (Number.isFinite(value)) patchMaterial({ uvScale: [node.material.uvScale[0], value] });
                      }}
                    />
                  </label>
                </div>
                <div className="uv-row">
                  <label>
                    Offset U
                    <input
                      type="number"
                      min={-8}
                      max={8}
                      step={0.05}
                      value={node.material.uvOffset[0]}
                      onChange={(event) => {
                        if (event.target.value === "") return;
                        const value = Number(event.target.value);
                        if (Number.isFinite(value)) patchMaterial({ uvOffset: [value, node.material.uvOffset[1]] });
                      }}
                    />
                  </label>
                  <label>
                    Offset V
                    <input
                      type="number"
                      min={-8}
                      max={8}
                      step={0.05}
                      value={node.material.uvOffset[1]}
                      onChange={(event) => {
                        if (event.target.value === "") return;
                        const value = Number(event.target.value);
                        if (Number.isFinite(value)) patchMaterial({ uvOffset: [node.material.uvOffset[0], value] });
                      }}
                    />
                  </label>
                </div>
                <label className="field">
                  UV rotation (deg)
                  <input
                    type="number"
                    min={0}
                    max={360}
                    step={1}
                    value={node.material.uvRotation}
                    onChange={(event) => {
                      if (event.target.value === "") return;
                      const value = Number(event.target.value);
                      if (Number.isFinite(value)) patchMaterial({ uvRotation: value });
                    }}
                  />
                </label>
              </>
            )}
          </div>
          <div className="bake-panel">
            <div className="timeline-head">
              <p className="kicker">Bake texture</p>
              <span className="timeline-meta">512 px</span>
            </div>
            <p className="muted">Freeze the current procedural material and studio lighting into an albedo image.</p>
            <button type="button" className="btn" disabled={bakeBusy} onClick={() => void bakeTexture()}>
              <Sparkles /> {bakeBusy ? "Baking…" : node.material.image ? "Re-bake texture" : "Bake texture"}
            </button>
            {bakeNote && <p className={bakeNote.error ? "muted warn" : "muted"}>{bakeNote.text}</p>}
          </div>
          <Slider
            label="Metal"
            value={node.material.metalness}
            onStart={() => { base.current = useMeshwick.getState().scene; }}
            onChange={(value) => useMeshwick.getState().patchNode(node.id, (current) => ({ ...current, material: { ...current.material, metalness: value } }), false)}
            onEnd={() => {
              const prev = base.current;
              if (prev && JSON.stringify(prev) !== JSON.stringify(useMeshwick.getState().scene)) useMeshwick.getState().pushPast(prev);
            }}
          />
          <Slider
            label="Rough"
            value={node.material.roughness}
            onStart={() => { base.current = useMeshwick.getState().scene; }}
            onChange={(value) => useMeshwick.getState().patchNode(node.id, (current) => ({ ...current, material: { ...current.material, roughness: value } }), false)}
            onEnd={() => {
              const prev = base.current;
              if (prev && JSON.stringify(prev) !== JSON.stringify(useMeshwick.getState().scene)) useMeshwick.getState().pushPast(prev);
            }}
          />
          <Slider
            label="Opacity"
            value={node.material.opacity}
            onStart={() => { base.current = useMeshwick.getState().scene; }}
            onChange={(value) => useMeshwick.getState().patchNode(node.id, (current) => ({ ...current, material: { ...current.material, opacity: Math.max(0.15, value) } }), false)}
            onEnd={() => {
              const prev = base.current;
              if (prev && JSON.stringify(prev) !== JSON.stringify(useMeshwick.getState().scene)) useMeshwick.getState().pushPast(prev);
            }}
          />
          <label className="field">
            Glow colour
            <input
              type="color"
              value={node.material.emissive}
              onChange={(event) => useMeshwick.getState().patchNode(node.id, (current) => ({ ...current, material: mergeMaterial(current.material, { emissive: event.target.value }) }), true)}
            />
          </label>
          <Slider
            label="Glow intensity"
            value={node.material.emissiveIntensity / 5}
            onStart={() => { base.current = useMeshwick.getState().scene; }}
            onChange={(value) => useMeshwick.getState().patchNode(node.id, (current) => ({ ...current, material: { ...current.material, emissiveIntensity: value * 5 } }), false)}
            onEnd={() => {
              const prev = base.current;
              if (prev && JSON.stringify(prev) !== JSON.stringify(useMeshwick.getState().scene)) useMeshwick.getState().pushPast(prev);
            }}
          />
        </>
      )}
      <div className="row-actions">
        <button type="button" className="btn" onClick={() => {
          const result = applyTool(useMeshwick.getState().scene, "meshwick_ground", { id: node.id });
          useMeshwick.getState().commit(result.scene, node.id);
        }}>
          Drop
        </button>
        <button type="button" className="btn" onClick={() => {
          const result = applyTool(useMeshwick.getState().scene, "meshwick_drape", { id: node.id });
          useMeshwick.getState().commit(result.scene, result.ok === false ? node.id : result.scene.nodes.at(-1)?.id ?? node.id);
        }}>
          Drape
        </button>
        <button type="button" className="btn" onClick={() => {
          const result = applyTool(useMeshwick.getState().scene, "meshwick_erode", { id: node.id });
          useMeshwick.getState().commit(result.scene, node.id);
        }}>
          Erode
        </button>
        <button type="button" className="btn" onClick={() => {
          const result = applyTool(useMeshwick.getState().scene, "meshwick_collision", { id: node.id, shape: "hull" });
          useMeshwick.getState().commit(result.scene, result.ok === false ? node.id : result.scene.nodes.at(-1)?.id ?? node.id);
        }}>
          Proxy
        </button>
        <button type="button" className="btn" onClick={() => {
          const result = applyTool(useMeshwick.getState().scene, "meshwick_paint_rule", { id: node.id, rule: "height" });
          useMeshwick.getState().commit(result.scene, node.id);
        }}>
          Paint
        </button>
        <button type="button" className="btn" onClick={() => {
          const result = applyTool(useMeshwick.getState().scene, "meshwick_duplicate", { id: node.id });
          useMeshwick.getState().commit(result.scene, result.scene.nodes.at(-1)?.id ?? null);
        }}>
          <Copy /> Copy
        </button>
        <button type="button" className="btn danger" onClick={() => {
          const result = applyTool(useMeshwick.getState().scene, "meshwick_delete", { id: node.id });
          useMeshwick.getState().commit(result.scene, null);
        }}>
          <Trash2 /> Delete
        </button>
      </div>
    </div>
  );
}

function VecFields({ label, value, onChange, step = 0.1 }: { label: string; value: Vec3; step?: number; onChange: (axis: 0 | 1 | 2, value: number) => void }) {
  return (
    <fieldset className="vecs">
      <legend>{label}</legend>
      {(["X", "Y", "Z"] as const).map((axis, index) => (
        <label key={axis}>
          {axis}
          <input
            type="number"
            step={step}
            value={Number(value[index as 0 | 1 | 2].toFixed(3))}
            onChange={(event) => onChange(index as 0 | 1 | 2, Number(event.target.value))}
          />
        </label>
      ))}
    </fieldset>
  );
}

function Slider({ label, value, onChange, onStart, onEnd }: { label: string; value: number; onChange: (value: number) => void; onStart: () => void; onEnd: () => void }) {
  return (
    <label className="field">
      {label}
      <input
        type="range"
        min={0}
        max={1}
        step={0.01}
        value={value}
        onPointerDown={onStart}
        onChange={(event) => onChange(Number(event.target.value))}
        onPointerUp={onEnd}
      />
    </label>
  );
}

function AutoLodPanel({ node }: { node: SceneNode }) {
  const [levels, setLevels] = useState(3);
  const [note, setNote] = useState("");
  const build = () => {
    const result = applyTool(useMeshwick.getState().scene, "meshwick_auto_lod", { id: node.id, levels });
    setNote(result.note);
    if (result.ok === false) return;
    useMeshwick.getState().commit(result.scene, node.id);
  };
  return (
    <div className="lod-panel">
      <div className="timeline-head">
        <p className="kicker">Auto LOD</p>
        <span className="timeline-meta">decimated</span>
      </div>
      <label className="field">
        Detail levels
        <input
          type="number"
          min={2}
          max={MAX_LOD_LEVELS}
          step={1}
          value={levels}
          onChange={(event) => setLevels(Math.min(MAX_LOD_LEVELS, Math.max(2, Math.round(Number(event.target.value) || 2))))}
        />
      </label>
      <button type="button" className="btn" onClick={build}>
        <Layers /> Build LOD levels
      </button>
      <p className="muted">{note || "Copies this mesh into lighter decimated levels; the original stays highest detail."}</p>
    </div>
  );
}

function LodPanel({ lod, nodeId }: { lod: SceneLod; nodeId: string }) {
  const scene = useMeshwick((state) => state.scene);
  const rename = (name: string) =>
    useMeshwick.getState().patchLod(lod.id, (current) => ({ ...current, name: name.slice(0, 48) }), false);
  const setDistance = (levelId: string, distance: number) => {
    const levels = lod.levels.map((level) => (level.nodeId === levelId ? { ...level, distance } : level));
    const result = applyTool(useMeshwick.getState().scene, "meshwick_update_lod", { id: lod.id, levels });
    if (result.ok === false) return;
    useMeshwick.getState().commit(result.scene);
  };
  const unlink = () => {
    const result = applyTool(useMeshwick.getState().scene, "meshwick_delete_lod", { id: lod.id });
    if (result.ok === false) return;
    useMeshwick.getState().commit(result.scene);
  };
  return (
    <div className="lod-panel">
      <div className="timeline-head">
        <p className="kicker">Levels of detail</p>
        <span className="timeline-meta">{lod.levels.length} levels</span>
      </div>
      <label className="field">
        Set name
        <input value={lod.name} onChange={(event) => rename(event.target.value)} />
      </label>
      <div className="lod-levels">
        {lod.levels.map((level, index) => {
          const item = scene.nodes.find((node) => node.id === level.nodeId);
          return (
            <div key={level.nodeId} className={level.nodeId === nodeId ? "lod-level is-on" : "lod-level"}>
              <button
                type="button"
                className="lod-level-main"
                onClick={() => useMeshwick.getState().select(level.nodeId)}
              >
                <span className="lod-index">L{index}</span>
                <span>
                  <strong>{level.name}</strong>
                  <em>{item?.name ?? "Missing mesh"}</em>
                </span>
              </button>
              {index === 0 ? (
                <span className="lod-distance">nearest</span>
              ) : (
                <label className="lod-distance">
                  from
                  <input
                    type="number"
                    min={0.1}
                    max={40}
                    step={0.5}
                    value={level.distance}
                    aria-label={`${level.name} distance`}
                    onChange={(event) => setDistance(level.nodeId, Number(event.target.value))}
                  />
                  m
                </label>
              )}
            </div>
          );
        })}
      </div>
      <button type="button" className="text-btn" onClick={unlink}>Unlink LOD set</button>
      <p className="muted">One level renders at a time as the camera moves. Selecting a level previews it.</p>
    </div>
  );
}

const DEFAULT_WEIGHT_PREVIEW = { paint: false, radius: 0.35, strength: 0.5, mode: "add" as const };

function RigPanel({ node, rig }: { node: SceneNode; rig?: SceneRig }) {
  const playhead = useMeshwick((state) => state.playhead);
  const weightPreview = useMeshwick((state) => state.weightPreview);
  const setWeightPreview = useMeshwick((state) => state.setWeightPreview);
  const [posing, setPosing] = useState(false);
  const [boneCount, setBoneCount] = useState(3);
  const [template, setTemplate] = useState<"chain" | RigTemplate>("chain");
  const [error, setError] = useState("");
  useEffect(() => {
    setPosing(false);
    setError("");
  }, [node.id]);

  if (!rig) {
    if (!canRigNode(node)) return null;
    const create = () => {
      const current = useMeshwick.getState().scene;
      if (current.rigs.length >= MAX_RIGS) {
        setError(`Rig cap reached (${MAX_RIGS}). Delete a rig before adding another.`);
        return;
      }
      const next =
        template === "chain"
          ? createDefaultRig(node, boneCount, `${node.name} rig`)
          : createTemplateRig(node, template, `${node.name} ${template} rig`);
      useMeshwick.getState().commit({ ...current, rigs: [...current.rigs, next] }, node.id);
      setError("");
      setPosing(true);
    };
    return (
      <div className="rig-panel">
        <div className="timeline-head">
          <p className="kicker">Rigging</p>
          <span className="timeline-meta">Auto weights</span>
        </div>
        <p className="muted">Fit a branched skeleton to this mesh, then pose it and key the bones into the GLB animation.</p>
        <div className="rig-create">
          <label className="field">
            Template
            <select
              value={template}
              onChange={(event) => setTemplate(event.target.value as "chain" | RigTemplate)}
            >
              <option value="chain">Vertical chain</option>
              {RIG_TEMPLATES.map((id) => (
                <option key={id} value={id}>
                  {id === "humanoid" ? "Humanoid (11 bones)" : "Quadruped (12 bones)"}
                </option>
              ))}
            </select>
          </label>
          {template === "chain" && (
            <label className="field">
              Bones
              <input
                type="number"
                min={2}
                max={MAX_RIG_BONES}
                step={1}
                value={boneCount}
                onChange={(event) => setBoneCount(Math.max(2, Math.min(MAX_RIG_BONES, Number(event.target.value) || 3)))}
              />
            </label>
          )}
          <button type="button" className="btn" onClick={create}>
            <Crosshair /> Create rig
          </button>
        </div>
        {error && <p className="muted warn">{error}</p>}
      </div>
    );
  }

  const pose = sampleRigPose(rig, playhead);
  const replaceRig = (next: SceneRig) => {
    const current = useMeshwick.getState().scene;
    useMeshwick.getState().commit(
      { ...current, rigs: current.rigs.map((item) => (item.id === next.id ? next : item)) },
      node.id,
    );
  };
  const setBoneRotation = (boneId: string, axis: 0 | 1 | 2, value: number) => {
    if (!Number.isFinite(value)) return;
    const current = useMeshwick.getState().scene;
    const currentRig = current.rigs.find((item) => item.id === rig.id);
    if (!currentRig) return;
    const rotation = [...(sampleRigPose(currentRig, playhead)[boneId] ?? [0, 0, 0])] as Vec3;
    rotation[axis] = value;
    replaceRig(updateRigPose(currentRig, playhead, boneId, rotation));
  };
  const remove = () => {
    if (weightPreview?.rigId === rig.id) setWeightPreview(null);
    const current = useMeshwick.getState().scene;
    useMeshwick.getState().commit(
      { ...current, rigs: current.rigs.filter((item) => item.id !== rig.id) },
      node.id,
    );
  };
  const weightBoneId =
    weightPreview?.rigId === rig.id && rig.bones.some((bone) => bone.id === weightPreview.boneId)
      ? weightPreview.boneId
      : null;
  const painting = Boolean(weightBoneId && weightPreview?.paint);
  const painted = rig.weightOverrides?.length ?? 0;
  const setBrush = (patch: Partial<Pick<WeightPreview, "paint" | "radius" | "strength" | "mode">>) => {
    if (weightPreview?.rigId !== rig.id) return;
    setWeightPreview({ ...weightPreview, ...patch });
  };
  const toggleWeights = () => {
    if (weightBoneId) {
      setWeightPreview(null);
      return;
    }
    const first = rig.bones[0];
    if (first) setWeightPreview({ rigId: rig.id, boneId: first.id, ...DEFAULT_WEIGHT_PREVIEW });
  };
  const chooseWeightBone = (boneId: string) => {
    if (weightPreview?.rigId === rig.id) setWeightPreview({ ...weightPreview, boneId });
    else setWeightPreview({ rigId: rig.id, boneId, ...DEFAULT_WEIGHT_PREVIEW });
  };
  const togglePaint = () => {
    if (!weightBoneId) return;
    setPosing(false);
    setBrush({ paint: !painting });
  };
  const resetWeights = () => replaceRig({ ...rig, weightOverrides: undefined });

  return (
    <div className="rig-panel">
      <div className="timeline-head">
        <p className="kicker">Rig</p>
        <span className="timeline-meta">
          {rig.bones.length} bones · {rig.keys.length} pose keys{painted ? ` · ${painted} painted` : ""}
        </span>
      </div>
      <p className="muted">Automatic weights across the skeleton. Paint to override them, or pose and key the bones.</p>
      <div className="rig-presets">
        <span className="muted">Pose preset</span>
        {POSE_PRESETS.map((preset: PosePreset) => (
          <button
            key={preset}
            type="button"
            className="btn"
            onClick={() => replaceRig(applyPosePreset(rig, preset).rig)}
          >
            {preset.charAt(0).toUpperCase() + preset.slice(1)}
          </button>
        ))}
      </div>
      <div className="row-actions">
        <button
          type="button"
          className={posing ? "btn btn-primary" : "btn"}
          onClick={() => {
            const next = !posing;
            setPosing(next);
            if (next && painting) setBrush({ paint: false });
          }}
        >
          <Focus /> {posing ? "Done posing" : "Pose mode"}
        </button>
        <button
          type="button"
          className="btn"
          disabled={!rig.keys.length && rig.bones.every((bone) => bone.rotation.every((value) => value === 0))}
          onClick={() => replaceRig(resetRigPose(rig))}
        >
          Reset pose
        </button>
        <button
          type="button"
          className={weightBoneId ? "btn btn-primary" : "btn"}
          aria-pressed={Boolean(weightBoneId)}
          onClick={toggleWeights}
        >
          <Palette /> Weights
        </button>
        <button
          type="button"
          className={painting ? "btn btn-primary" : "btn"}
          aria-pressed={painting}
          disabled={!weightBoneId}
          onClick={togglePaint}
        >
          <Palette /> {painting ? "Done painting" : "Paint weights"}
        </button>
        <button
          type="button"
          className="btn"
          onClick={() => {
            const result = applyTool(useMeshwick.getState().scene, "meshwick_joint_fill", { id: node.id });
            if (result.ok !== false) useMeshwick.getState().commit(result.scene, node.id);
            setError(result.note);
          }}
        >
          <Sparkles /> Fill joints
        </button>
        <button type="button" className="btn danger" onClick={remove}>
          <Trash2 /> Remove rig
        </button>
      </div>
      {weightBoneId && (
        <div className="rig-weight-view">
          <label className="field">
            Weight bone
            <select value={weightBoneId} onChange={(event) => chooseWeightBone(event.target.value)}>
              {rig.bones.map((bone) => (
                <option key={bone.id} value={bone.id}>
                  {bone.name}
                </option>
              ))}
            </select>
          </label>
          <div className="weight-legend" aria-hidden="true">
            <span>0</span>
            <i />
            <span>1</span>
          </div>
          {painting && (
            <div className="weight-brush">
              <label className="field">
                Radius
                <input
                  type="range"
                  min={0.1}
                  max={2}
                  step={0.05}
                  value={weightPreview?.radius ?? 0.35}
                  onChange={(event) => setBrush({ radius: Number(event.target.value) })}
                />
              </label>
              <label className="field">
                Strength
                <input
                  type="range"
                  min={0.05}
                  max={1}
                  step={0.05}
                  value={weightPreview?.strength ?? 0.5}
                  onChange={(event) => setBrush({ strength: Number(event.target.value) })}
                />
              </label>
              <label className="field">
                Mode
                <select
                  value={weightPreview?.mode ?? "add"}
                  onChange={(event) => setBrush({ mode: event.target.value === "subtract" ? "subtract" : "add" })}
                >
                  <option value="add">Add influence</option>
                  <option value="subtract">Subtract influence</option>
                </select>
              </label>
            </div>
          )}
          <p className="muted">
            {painting
              ? "Drag on the mesh to paint the selected bone. The rig is shown in its rest pose while painting."
              : "Selected-bone influence. Blue is none; red is full."}
          </p>
          <button type="button" className="text-btn" disabled={!painted} onClick={resetWeights}>
            Reset painted weights{painted ? ` (${painted})` : ""}
          </button>
        </div>
      )}
      {posing && (
        <div className="rig-bones">
          <div className="rig-bone-head">
            <span>Bone</span>
            <span>X</span>
            <span>Y</span>
            <span>Z</span>
          </div>
          {rig.bones.map((bone) => (
            <div className="rig-bone" key={bone.id}>
              <strong>{bone.name}</strong>
              {([0, 1, 2] as const).map((axis) => (
                <input
                  key={axis}
                  type="number"
                  step={5}
                  min={-720}
                  max={720}
                  aria-label={`${bone.name} ${["X", "Y", "Z"][axis]} rotation`}
                  value={Number((pose[bone.id]?.[axis] ?? 0).toFixed(1))}
                  onChange={(event) => {
                    if (event.target.value === "") return;
                    setBoneRotation(bone.id, axis, Number(event.target.value));
                  }}
                />
              ))}
            </div>
          ))}
          <p className="muted">Bone rotation in degrees at {playhead.toFixed(2)}s.</p>
        </div>
      )}
    </div>
  );
}

function AnimationTimeline({ node }: { node: SceneNode | null }) {
  const scene = useMeshwick((state) => state.scene);
  const playhead = useMeshwick((state) => state.playhead);
  const playing = useMeshwick((state) => state.playing);
  const setPlayhead = useMeshwick((state) => state.setPlayhead);
  const setPlaying = useMeshwick((state) => state.setPlaying);
  const duration = scene.animation.duration;
  const tracks = node ? scene.animation.tracks.filter((track) => track.nodeId === node.id) : [];
  const selectedRig = node ? scene.rigs.find((rig) => rig.nodeId === node.id) : undefined;
  const rigKeyCount = scene.rigs.reduce((sum, rig) => sum + rig.keys.length, 0);
  const hasMotion = scene.animation.tracks.length > 0 || rigKeyCount > 0;
  const properties: AnimationProperty[] = node?.kind === "model"
    ? ["position", "rotation", "scale"]
    : ["position", "rotation", "scale", "color", "opacity"];

  const addKey = (property: AnimationProperty) => {
    if (!node) return;
    const current = useMeshwick.getState().scene.nodes.find((item) => item.id === node.id);
    if (!current) return;
    const animation = addKeyframe(scene.animation, current, property, Math.min(playhead, duration));
    useMeshwick.getState().commit({ ...scene, animation });
  };

  const setDuration = (value: number) => {
    const next = Math.max(0.5, Math.min(60, Number.isFinite(value) ? value : duration));
    const animation = {
      ...scene.animation,
      duration: next,
      tracks: scene.animation.tracks.map((track) => ({
        ...track,
        keys: track.keys.filter((key) => key.t <= next),
      })),
    };
    const rigs = scene.rigs.map((rig) => ({ ...rig, keys: rig.keys.filter((key) => key.t <= next) }));
    useMeshwick.getState().commit({ ...scene, animation, rigs });
  };

  return (
    <div className="timeline">
      <div className="timeline-head">
        <p className="kicker">Animation</p>
        <button
          type="button"
          className="btn"
          disabled={!hasMotion}
          onClick={() => setPlaying(!playing)}
        >
          {playing ? <Pause /> : <Play />} {playing ? "Pause" : "Play"}
        </button>
        <button
          type="button"
          className="text-btn"
          onClick={() => {
            setPlaying(false);
            setPlayhead(0);
          }}
        >
          Reset
        </button>
        <label className="timeline-duration">
          Length
          <input
            type="number"
            min={0.5}
            max={60}
            step={0.5}
            value={duration}
            onChange={(event) => setDuration(Number(event.target.value))}
          />
        </label>
      </div>
      <input
        className="timeline-scrub"
        aria-label="Animation playhead"
        type="range"
        min={0}
        max={duration}
        step={0.01}
        value={Math.min(playhead, duration)}
        onChange={(event) => setPlayhead(Number(event.target.value))}
      />
      <div className="timeline-meta">
        <span>{playhead.toFixed(2)}s</span>
        <span>{scene.animation.tracks.length} track{scene.animation.tracks.length === 1 ? "" : "s"}{rigKeyCount ? ` · ${rigKeyCount} pose` : ""}</span>
      </div>
      {node ? (
        <>
          <div className="row-actions timeline-key-actions">
            {properties.map((property) => (
              <button key={property} type="button" className="chip" onClick={() => addKey(property)}>
                + {ANIMATION_LABELS[property]}
              </button>
            ))}
          </div>
          {tracks.length === 0 ? (
            <p className="muted">
              {selectedRig?.keys.length
                ? "Pose changes are keyed in the Rig panel at the playhead."
                : "Set the playhead, then key a property. Add another key at a new time to animate it."}
            </p>
          ) : (
            tracks.map((track) => (
              <div className="timeline-track" key={track.property}>
                <strong>{ANIMATION_LABELS[track.property]}</strong>
                <span>{track.keys.map((key) => key.t.toFixed(2)).join(" · ")}s</span>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={`Remove ${ANIMATION_LABELS[track.property]} track`}
                  onClick={() => useMeshwick.getState().commit({ ...scene, animation: removeTrack(scene.animation, node.id, track.property) })}
                >
                  <Trash2 />
                </button>
              </div>
            ))
          )}
          <p className="muted">Transform keys export to glTF. Color and opacity preview in Meshwick.</p>
        </>
      ) : (
        <p className="muted">Select a mesh to add keyframes.</p>
      )}
      <button
        type="button"
        className="text-btn"
        disabled={!hasMotion}
        onClick={() => {
          setPlaying(false);
          setPlayhead(0);
          useMeshwick.getState().commit({
            ...scene,
            animation: { ...scene.animation, tracks: [] },
            rigs: scene.rigs.map((rig) => ({ ...rig, keys: [] })),
          });
        }}
      >
        Clear all tracks
      </button>
    </div>
  );
}

function WirePane({
  sid,
  wireText,
  activity,
  copied,
  shotUrl,
  onCopy,
  onRun,
  onShot,
  onRevert,
}: {
  sid: string;
  wireText: string;
  activity: ActivityView[];
  copied: boolean;
  shotUrl: string;
  onCopy: () => void;
  onRun: () => void;
  onShot: () => void;
  onRevert: (entry: ActivityView) => void;
}) {
  return (
    <div className="wire">
      <p className="muted">
        Agents call <code>meshwick_camera</code>, then <code>meshwick_screenshot</code>. The JPEG is the live viewport, so this tab has to stay open. The copied config carries this session, so an agent edits and captures the same live scene.
      </p>
      <p className="mono">session {sid}</p>
      <div className="activity">
        <div className="timeline-head">
          <p className="kicker">Agent activity</p>
          <span className="timeline-meta">{activity.length ? `${activity.length} calls` : "none"}</span>
        </div>
        {activity.length ? (
          [...activity].reverse().map((entry) => (
            <div key={entry.id} className={entry.status === "error" ? "activity-row is-error" : "activity-row"}>
              <div className="activity-main">
                <strong>{entry.tool}</strong>
                <span className="activity-meta">
                  {entry.status === "error" ? "error" : `${entry.durationMs} ms`} · rev {entry.revBefore} → {entry.revAfter}
                </span>
                <p>{entry.summary}</p>
                <code className="activity-args" title={entry.args}>{entry.args}</code>
                {!entry.revertible && entry.revertNote && <span className="activity-note">{entry.revertNote}</span>}
              </div>
              {entry.revertible && (
                <button type="button" className="text-btn" onClick={() => onRevert(entry)}>Revert</button>
              )}
            </div>
          ))
        ) : (
          <p className="muted">No agent calls recorded yet.</p>
        )}
      </div>
      {shotUrl && <img className="shot" src={shotUrl} alt="Latest viewport capture" />}
      <div className="row-actions">
        <button type="button" className="btn" onClick={onShot}><Camera /> Capture</button>
        <button type="button" className="btn" onClick={onRun}>List tools</button>
        <button type="button" className="btn" onClick={onCopy}>{copied ? <Check /> : <Copy />} {copied ? "Copied" : "Copy config"}</button>
      </div>
      <pre className="wire-log">{wireText}</pre>
    </div>
  );
}
