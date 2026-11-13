import { turntableCameras } from "./camera";
import { SERVER_INSTRUCTIONS, TOOLS, catalogResource } from "./catalog";
import { ASSET_TOOL_NAMES, applyAssetTool, assetSummary, sanitizeAssets, type PrefabAsset } from "./assets";
import { applyBooleanTool, applyTool } from "./ops";
import { buildRecipe } from "./recipes";
import { RECIPES, defaultCamera, defaultScene, describeScene, estimateTris, sanitizeScene, type CameraDoc, type SceneDoc } from "./types";

type Rpc = { jsonrpc?: string; id?: unknown; method?: string; params?: Record<string, unknown> };

type Shot = { at: number; mimeType: string; data: string; width: number; height: number };

type Reel = {
  token: string;
  steps: ["front", "right", "back", "top"];
  cameras: CameraDoc[];
  index: number;
  shots: Shot[];
  restore?: CameraDoc;
};

type Bucket = { scene: SceneDoc; assets: PrefabAsset[]; assetRev: number; touched: number; shot?: Shot; lookAt?: number; reel?: Reel; rev: number };

const globalRef = globalThis as typeof globalThis & { __meshwickSessions?: Map<string, Bucket> };

function sessions(): Map<string, Bucket> {
  globalRef.__meshwickSessions ??= new Map();
  return globalRef.__meshwickSessions;
}

function touch(
  id: string,
  scene: SceneDoc,
  look = false,
  mutates = false,
  nextAssets?: PrefabAsset[],
  assetMutates = false,
) {
  const map = sessions();
  const prev = map.get(id);
  map.set(id, {
    scene,
    assets: nextAssets ?? prev?.assets ?? [],
    assetRev: assetMutates ? Math.max(Date.now(), (prev?.assetRev ?? 0) + 1) : prev?.assetRev ?? 0,
    touched: Date.now(),
    shot: prev?.shot,
    lookAt: look ? Date.now() : prev?.lookAt,
    reel: prev?.reel,
    rev: (prev?.rev ?? 0) + (mutates ? 1 : 0),
  });
  if (map.size > 60) {
    const oldest = [...map.entries()].sort((a, b) => a[1].touched - b[1].touched)[0];
    if (oldest) map.delete(oldest[0]);
  }
}

/** Create or revive the bucket for a client-supplied or freshly issued session. */
function ensureSession(id: string): Bucket {
  const map = sessions();
  const existing = map.get(id);
  if (existing && Date.now() - existing.touched <= 30 * 60 * 1000) {
    existing.touched = Date.now();
    return existing;
  }
  const next: Bucket = { scene: defaultScene(), assets: [], assetRev: 0, touched: Date.now(), rev: 0 };
  map.set(id, next);
  return next;
}

function newSessionId(): string {
  const random = typeof crypto.randomUUID === "function" ? crypto.randomUUID().replace(/-/g, "").slice(0, 16) : Math.random().toString(36).slice(2, 12);
  return `k${random}`;
}

function loadSession(id: string | null): SceneDoc | null {
  if (!id) return null;
  const bucket = sessions().get(id);
  if (!bucket) return null;
  if (Date.now() - bucket.touched > 30 * 60 * 1000) {
    sessions().delete(id);
    return null;
  }
  bucket.touched = Date.now();
  return bucket.scene;
}

const cors: Record<string, string> = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "content-type, mcp-session-id, mcp-protocol-version, accept",
  "access-control-allow-methods": "GET, POST, DELETE, OPTIONS",
  "access-control-expose-headers": "mcp-session-id",
  "cache-control": "no-store",
};

function json(body: unknown, status = 200, sessionId?: string | null): Response {
  const headers: Record<string, string> = { ...cors, "content-type": "application/json" };
  if (sessionId) headers["mcp-session-id"] = sessionId;
  return new Response(JSON.stringify(body), { status, headers });
}

function ok(id: unknown, result: unknown, sessionId?: string | null) {
  return json({ jsonrpc: "2.0", id, result }, 200, sessionId);
}

function fail(id: unknown, code: number, message: string, sessionId?: string | null) {
  return json({ jsonrpc: "2.0", id, error: { code, message } }, 200, sessionId);
}

export function sessionIdFrom(request: Request): string | null {
  // A join link (?session=meshwick_…) lets an agent edit the live studio scene;
  // the header stays authoritative once a client has been issued an id.
  const candidates = [request.headers.get("mcp-session-id"), new URL(request.url).searchParams.get("session")];
  for (const candidate of candidates) {
    if (candidate && /^[a-zA-Z0-9_-]{8,64}$/.test(candidate)) return candidate;
  }
  return null;
}

function baseScene(args: Record<string, unknown>, session: SceneDoc | null): SceneDoc {
  if (args.scene && typeof args.scene === "object") return sanitizeScene(args.scene);
  return session ?? defaultScene();
}

function toolResult(scene: SceneDoc, note: string, isError = false) {
  const tris = scene.nodes.reduce((sum, node) => sum + estimateTris(node), 0);
  const summary = note || describeScene(scene);
  return {
    content: [{ type: "text", text: summary }],
    structuredContent: { summary, scene, stats: { nodes: scene.nodes.length, triangles: tris } },
    isError,
  };
}

const MUTATORS = new Set([
  "meshwick_load_scene",
  "meshwick_clear",
  "meshwick_set_environment",
  "meshwick_add_primitive",
  "meshwick_add_kit",
  "meshwick_add_lathe",
  "meshwick_add_extrude",
  "meshwick_add_lowpoly",
  "meshwick_add_character",
  "meshwick_gear",
  "meshwick_rope",
  "meshwick_png_3d",
  "meshwick_displace",
  "meshwick_palette",
  "meshwick_sculpt",
  "meshwick_cut",
  "meshwick_shatter",
  "meshwick_explode",
  "meshwick_merge",
  "meshwick_scatter",
  "meshwick_path_array",
  "meshwick_drape",
  "meshwick_erode",
  "meshwick_attach",
  "meshwick_boolean",
  "meshwick_collision",
  "meshwick_paint_rule",
  "meshwick_joint_fill",
  "meshwick_set_transform",
  "meshwick_set_material",
  "meshwick_set_shader",
  "meshwick_camera",
  "meshwick_rename",
  "meshwick_delete",
  "meshwick_duplicate",
  "meshwick_add_light",
  "meshwick_recipe",
  "meshwick_compose",
  "meshwick_repeat",
  "meshwick_ground",
  "meshwick_create_lod",
  "meshwick_auto_lod",
  "meshwick_update_lod",
  "meshwick_delete_lod",
  "meshwick_rig",
  "meshwick_pose",
  "meshwick_add_asset",
]);

async function dispatch(msg: Rpc, session: SceneDoc | null, sessionId: string | null): Promise<{ body: unknown; scene: SceneDoc | null; look?: boolean; mutates?: boolean; assets?: PrefabAsset[]; assetMutates?: boolean } | null> {
  const id = msg.id;
  const method = msg.method ?? "";
  const params = msg.params ?? {};
  if (method === "notifications/meshwick_frame") {
    const image = typeof params.image === "string" ? params.image : "";
    const width = Math.round(Number(params.width) || 0);
    const height = Math.round(Number(params.height) || 0);
    if (sessionId && image.length > 80 && image.length < 340_000) {
      const map = sessions();
      const prev = map.get(sessionId);
      const shot: Shot = { at: Date.now(), mimeType: "image/jpeg", data: image, width, height };
      map.set(sessionId, { scene: prev?.scene ?? session ?? defaultScene(), assets: prev?.assets ?? [], assetRev: prev?.assetRev ?? 0, touched: Date.now(), shot, lookAt: prev?.lookAt, reel: prev?.reel, rev: prev?.rev ?? 0 });
    }
    return null;
  }
  if (method === "notifications/meshwick_reel") {
    if (!sessionId) return null;
    const map = sessions();
    const prev = map.get(sessionId);
    const reel = prev?.reel;
    const step = typeof params.step === "string" ? params.step : "";
    const token = typeof params.token === "string" ? params.token : "";
    const image = typeof params.image === "string" ? params.image : "";
    if (!reel || reel.token !== token || reel.steps[reel.index] !== step || image.length < 80 || image.length > 340_000) return null;
    reel.shots.push({
      at: Date.now(),
      mimeType: "image/jpeg",
      data: image,
      width: Math.round(Number(params.width) || 0),
      height: Math.round(Number(params.height) || 0),
    });
    reel.index += 1;
    if (reel.index >= reel.steps.length) reel.restore = prev?.scene.camera ?? defaultCamera();
    return null;
  }
  if (method === "meshwick/pull") {
    const map = sessions();
    let bucket = sessionId ? map.get(sessionId) : undefined;
    const clientRev =
      typeof params.rev === "number" && Number.isFinite(params.rev) ? Math.max(0, Math.floor(params.rev)) : null;
    const incoming = params.scene && typeof params.scene === "object" ? sanitizeScene(params.scene) : null;
    let accepted = false;
    if (sessionId && !bucket) {
      bucket = { scene: incoming ?? session ?? defaultScene(), assets: [], assetRev: 0, touched: Date.now(), rev: incoming ? 1 : 0 };
      map.set(sessionId, bucket);
      accepted = Boolean(incoming);
    }
    if (bucket && incoming) {
      const serverAhead = clientRev !== null && bucket.rev > clientRev;
      const firstContactWithAgentScene = clientRev === null && bucket.rev > 0;
      if (!serverAhead && !firstContactWithAgentScene && JSON.stringify(bucket.scene) !== JSON.stringify(incoming)) {
        bucket.scene = incoming;
        bucket.rev += 1;
        bucket.touched = Date.now();
        accepted = true;
      }
    }
    const rev = bucket?.rev ?? 0;
    // Only hand a scene back when the agent/server side is ahead of the tab.
    const adopt =
      !accepted && bucket && (clientRev === null ? bucket.rev > 0 : bucket.rev > clientRev) ? bucket.scene : null;
    const sync = { rev, ...(adopt ? { scene: adopt } : {}) };
    const bound = bucket?.scene ?? session;
    const reel = bucket?.reel;
    if (!reel) return { scene: bound, body: { step: null, ...sync } };
    if (reel.restore) {
      const camera = reel.restore;
      reel.restore = undefined;
      return { scene: bound, body: { step: null, camera, ...sync } };
    }
    if (reel.index >= reel.steps.length) return { scene: bound, body: { step: null, ...sync } };
    return {
      scene: bound,
      body: { step: reel.steps[reel.index], token: reel.token, camera: reel.cameras[reel.index], ...sync },
    };
  }
  if (method.startsWith("notifications/")) return null;

  if (method === "initialize") {
    const requested = params.protocolVersion;
    const protocolVersion = requested === "2024-11-05" || requested === "2025-06-18" ? requested : "2025-03-26";
    return {
      scene: session,
      body: {
        protocolVersion,
        capabilities: { tools: { listChanged: false }, resources: {}, prompts: {} },
        serverInfo: { name: "meshwick", version: "1.0.0" },
        instructions: SERVER_INSTRUCTIONS,
      },
    };
  }
  if (method === "ping") return { scene: session, body: {} };
  if (method === "tools/list") {
    return { scene: session, body: { tools: TOOLS.map((tool) => ({ name: tool.name, description: tool.description, inputSchema: tool.inputSchema })) } };
  }
  if (method === "resources/list") {
    return {
      scene: session,
      body: {
        resources: [
          { uri: "meshwick://guide", name: "Meshwick guide", mimeType: "text/plain" },
          { uri: "meshwick://catalog", name: "Shape and shader catalog", mimeType: "application/json" },
          { uri: "meshwick://recipes", name: "Layout recipes", mimeType: "application/json" },
          { uri: "meshwick://scene", name: "Session scene", mimeType: "text/plain" },
          { uri: "meshwick://assets", name: "Local asset library", mimeType: "application/json" },
        ],
      },
    };
  }
  if (method === "resources/read") {
    const uri = String(params.uri ?? "");
    let text = "Unknown resource";
    if (uri === "meshwick://guide") text = SERVER_INSTRUCTIONS;
    if (uri === "meshwick://catalog") text = JSON.stringify(catalogResource(), null, 2);
    if (uri === "meshwick://recipes") {
      text = JSON.stringify(RECIPES.map((id) => ({ id, ...buildRecipe(id), nodes: undefined, lights: undefined, nodeCount: buildRecipe(id).nodes.length })));
    }
    if (uri === "meshwick://scene") text = describeScene(session ?? defaultScene());
    if (uri === "meshwick://assets") {
      const bucket = sessionId ? sessions().get(sessionId) : undefined;
      text = JSON.stringify((bucket?.assets ?? []).map(assetSummary), null, 2);
    }
    const mimeType = uri === "meshwick://catalog" || uri === "meshwick://recipes" || uri === "meshwick://assets" ? "application/json" : "text/plain";
    return { scene: session, body: { contents: [{ uri, mimeType, text }] } };
  }
  if (method === "prompts/list") {
    return {
      scene: session,
      body: {
        prompts: [
          {
            name: "prop_brief",
            description: "Turn a one-line art note into Meshwick tool calls.",
            arguments: [{ name: "brief", description: "What to block out", required: true }],
          },
        ],
      },
    };
  }
  if (method === "prompts/get") {
    const brief = String((params.arguments as { brief?: string } | undefined)?.brief ?? "a small prop");
    return {
      scene: session,
      body: {
        description: "Meshwick prop brief",
        messages: [
          {
            role: "user",
            content: {
              type: "text",
              text: `Build "${brief}" with meshwick_compose. Prefer kits. Y-up, base positions on y=0, stay inside x/z -6..6. Return the tool call only.`,
            },
          },
        ],
      },
    };
  }
  if (method === "tools/call") {
    const name = String(params.name ?? "");
    const args = (params.arguments && typeof params.arguments === "object" ? params.arguments : {}) as Record<string, unknown>;
    const known = TOOLS.some((tool) => tool.name === name);
    if (!known) {
      return { scene: session, body: toolResult(session ?? defaultScene(), `Unknown tool ${name}`, true) };
    }
    const base = name === "meshwick_load_scene" ? (session ?? defaultScene()) : baseScene(args, session);
    const stripped = { ...args };
    if (name !== "meshwick_load_scene") delete stripped.scene;
    if (ASSET_TOOL_NAMES.has(name)) {
      const bucket = sessionId ? sessions().get(sessionId) : undefined;
      const assetResult = applyAssetTool(base, bucket?.assets ?? [], name, stripped);
      const triangles = assetResult.scene.nodes.reduce((sum, node) => sum + estimateTris(node), 0);
      const body = {
        content: [{ type: "text", text: assetResult.note }],
        structuredContent: {
          summary: assetResult.note,
          scene: assetResult.scene,
          stats: { nodes: assetResult.scene.nodes.length, triangles },
          assets: assetResult.assets.map(assetSummary),
        },
        isError: assetResult.ok === false,
      };
      return {
        scene: assetResult.scene,
        body,
        look: name === "meshwick_add_asset" && assetResult.ok !== false,
        mutates: name === "meshwick_add_asset" && assetResult.ok !== false,
        assets: assetResult.assets,
        assetMutates: assetResult.assetMutates === true,
      };
    }
    const result = name === "meshwick_boolean" ? await applyBooleanTool(base, stripped) : applyTool(base, name, stripped);
    const look = name !== "meshwick_get_scene" && name !== "meshwick_budget";
    const mutates = MUTATORS.has(name) && result.ok !== false;
    return { scene: result.scene, body: toolResult(result.scene, result.note, result.ok === false), look, mutates };
  }
  return { scene: session, body: { __error: true, id, code: -32601, message: `Method not found: ${method}` } };
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function shotResponse(msg: Rpc, request: Request): Promise<Response> {
  const sessionId = sessionIdFrom(request);
  const params = msg.params ?? {};
  const args = (params.arguments && typeof params.arguments === "object" ? params.arguments : {}) as { fresh?: boolean };
  const fresh = args.fresh !== false;
  const bucket = () => (sessionId ? sessions().get(sessionId) : undefined);
  let shot = bucket()?.shot;
  const lookAt = bucket()?.lookAt ?? 0;
  if (fresh) {
    const deadline = Date.now() + (lookAt ? 2200 : 1200);
    while (Date.now() < deadline) {
      shot = bucket()?.shot;
      if (shot && (!lookAt || shot.at >= lookAt - 40)) break;
      await sleep(90);
    }
  }
  shot = bucket()?.shot;
  if (!shot) {
    return ok(
      msg.id,
      {
        content: [{ type: "text", text: "No viewport frame yet. Open Meshwick so the studio can capture, then call meshwick_screenshot again." }],
        isError: true,
        structuredContent: { ready: false },
      },
      sessionId,
    );
  }
  const stale = Boolean(lookAt && shot.at + 40 < lookAt);
  const age = Date.now() - shot.at;
  const note = stale
    ? `Frame is ${Math.max(0, Math.round(age / 100) / 10)}s old and may predate the last camera move. Call meshwick_screenshot once more.`
    : `Viewport ${shot.width}×${shot.height}, captured ${Math.max(0, Math.round(age / 100) / 10)}s ago.`;
  return ok(
    msg.id,
    {
      content: [
        { type: "text", text: note },
        { type: "image", data: shot.data, mimeType: shot.mimeType },
      ],
      structuredContent: { ready: !stale, stale, width: shot.width, height: shot.height, ageMs: age },
    },
    sessionId,
  );
}

async function turntableResponse(msg: Rpc, request: Request): Promise<Response> {
  const sessionId = sessionIdFrom(request);
  const params = msg.params ?? {};
  const args = (params.arguments && typeof params.arguments === "object" ? params.arguments : {}) as Record<string, unknown>;
  const scene = baseScene(args, sessionId ? loadSession(sessionId) : null);
  const id = typeof args.id === "string" ? args.id : undefined;
  if (id && !scene.nodes.some((node) => node.id === id)) {
    return ok(msg.id, { content: [{ type: "text", text: "node not found" }], isError: true }, sessionId);
  }
  const token = `r${Date.now().toString(36)}`;
  const reel: Reel = {
    token,
    steps: ["front", "right", "back", "top"],
    cameras: turntableCameras(scene, id),
    index: 0,
    shots: [],
  };
  if (sessionId) {
    const map = sessions();
    const prev = map.get(sessionId);
    map.set(sessionId, { scene, assets: prev?.assets ?? [], assetRev: prev?.assetRev ?? 0, touched: Date.now(), shot: prev?.shot, lookAt: prev?.lookAt, reel, rev: prev?.rev ?? 0 });
  }
  const deadline = Date.now() + 9000;
  while (Date.now() < deadline) {
    const current = sessionId ? sessions().get(sessionId)?.reel : undefined;
    if (current?.token === token && current.shots.length >= 4) break;
    await sleep(120);
  }
  const done = sessionId ? sessions().get(sessionId)?.reel : undefined;
  const shots = done?.token === token ? done.shots : [];
  if (done?.token === token) {
    done.index = done.steps.length;
    if (!done.restore) done.restore = scene.camera;
  }
  if (!shots.length) {
    return ok(
      msg.id,
      {
        content: [{ type: "text", text: "No turntable frames. Keep the Meshwick tab open and call meshwick_turntable again." }],
        isError: true,
        structuredContent: { ready: false, views: [] },
      },
      sessionId,
    );
  }
  const labels = ["front", "right", "back", "top"].slice(0, shots.length);
  return ok(
    msg.id,
    {
      content: [
        { type: "text", text: `Turntable ${shots.length}/4: ${labels.join(", ")}.` },
        ...shots.map((shot) => ({ type: "image", data: shot.data, mimeType: shot.mimeType })),
      ],
      structuredContent: { ready: shots.length === 4, views: labels, width: shots[0]?.width ?? 0, height: shots[0]?.height ?? 0 },
    },
    sessionId,
  );
}

const PROJECT_TOOLS = new Set([
  "meshwick_save_project",
  "meshwick_list_projects",
  "meshwick_load_project",
  "meshwick_delete_project",
]);

async function projectToolResponse(msg: Rpc, request: Request): Promise<Response | null> {
  if (msg.method !== "tools/call" || msg.id === undefined || msg.id === null) return null;
  const params = msg.params ?? {};
  const name = String(params.name ?? "");
  if (!PROJECT_TOOLS.has(name)) return null;
  const sessionId = sessionIdFrom(request);
  const args = (params.arguments && typeof params.arguments === "object" ? params.arguments : {}) as Record<string, unknown>;
  const errorText = (text: string) => ok(msg.id, { content: [{ type: "text", text }], isError: true }, sessionId);
  try {
    const store = await import("./projects.server");
    if (name === "meshwick_list_projects") {
      const projects = await store.listProjects();
      const text = projects.length
        ? projects.map((project) => `${project.id} — ${project.name} — ${project.nodes} nodes — ${project.updatedAt}`).join("\n")
        : "No saved projects yet.";
      return ok(msg.id, { content: [{ type: "text", text }], structuredContent: { projects }, isError: false }, sessionId);
    }
    if (name === "meshwick_delete_project") {
      const id = typeof args.id === "string" ? args.id : "";
      if (!id) return errorText("project id is required");
      const deleted = await store.deleteProject(id);
      return ok(
        msg.id,
        { content: [{ type: "text", text: deleted ? `deleted project ${id}` : `project ${id} not found` }], structuredContent: { deleted }, isError: !deleted },
        sessionId,
      );
    }
    if (name === "meshwick_save_project") {
      const scene = args.scene && typeof args.scene === "object" ? sanitizeScene(args.scene) : loadSession(sessionId) ?? defaultScene();
      const saved = await store.saveProject({
        id: typeof args.id === "string" ? args.id : undefined,
        name: typeof args.name === "string" ? args.name : scene.name,
        scene,
      });
      if (sessionId) touch(sessionId, scene, false, false);
      return ok(msg.id, toolResult(scene, `saved project ${saved.name} (${saved.id})`), sessionId);
    }
    if (name === "meshwick_load_project") {
      const id = typeof args.id === "string" ? args.id : "";
      if (!id) return errorText("project id is required");
      const loaded = await store.loadProject(id);
      if (!loaded) return errorText(`project ${id} not found`);
      const scene = sanitizeScene(loaded.scene);
      if (sessionId) touch(sessionId, scene, false, true);
      return ok(msg.id, toolResult(scene, `loaded project ${loaded.name} (${loaded.id})`), sessionId);
    }
    return null;
  } catch (error) {
    return errorText(error instanceof Error ? error.message : "project storage failed");
  }
}

/** The browser-local prefab library mirrored for this MCP session. */
export function readSessionAssets(id: string): { assets: PrefabAsset[]; rev: number } {
  const bucket = sessions().get(id);
  if (!bucket || Date.now() - bucket.touched > 30 * 60 * 1000) {
    if (bucket) sessions().delete(id);
    return { assets: [], rev: 0 };
  }
  bucket.touched = Date.now();
  return { assets: bucket.assets, rev: bucket.assetRev };
}

/** Merge a browser library snapshot into the session, last writer wins. */
export function writeSessionAssets(
  id: string,
  assets: PrefabAsset[],
  rev: number,
): { assets: PrefabAsset[]; rev: number } {
  const bucket = ensureSession(id);
  if (rev >= bucket.assetRev) {
    bucket.assets = sanitizeAssets(assets);
    bucket.assetRev = Math.max(Math.floor(rev), Date.now());
    bucket.touched = Date.now();
  }
  return { assets: bucket.assets, rev: bucket.assetRev };
}

async function respond(msg: Rpc, request: Request): Promise<Response | null> {
  const params = msg.params ?? {};
  if (msg.method === "tools/call" && String(params.name ?? "") === "meshwick_screenshot" && msg.id !== undefined && msg.id !== null) {
    return shotResponse(msg, request);
  }
  if (msg.method === "tools/call" && String(params.name ?? "") === "meshwick_turntable" && msg.id !== undefined && msg.id !== null) {
    return turntableResponse(msg, request);
  }
  const projectResponse = await projectToolResponse(msg, request);
  if (projectResponse) return projectResponse;
  if (msg.id === undefined || msg.id === null) {
    void dispatch(msg, loadSession(sessionIdFrom(request)), sessionIdFrom(request));
    return null;
  }
  const sessionId = sessionIdFrom(request) ?? (msg.method === "initialize" ? newSessionId() : null);
  if (sessionId && msg.method === "initialize") ensureSession(sessionId);
  const session = loadSession(sessionId);
  const result = await dispatch(msg, session, sessionId);
  if (!result) return new Response(null, { status: 202, headers: cors });
  if (sessionId && result.scene && msg.method !== "initialize") {
    touch(sessionId, result.scene, Boolean(result.look), Boolean(result.mutates), result.assets, Boolean(result.assetMutates));
  }
  const body = result.body as { __error?: boolean; id?: unknown; code?: number; message?: string };
  if (body && body.__error) return fail(msg.id, body.code ?? -32601, body.message ?? "error", sessionId);
  return ok(msg.id, result.body, sessionId);
}

export async function handleMcp(request: Request): Promise<Response> {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (request.method === "GET") {
    return json({
      name: "meshwick",
      version: "1.0.0",
      transport: "streamable-http",
      protocol: "2025-03-26",
      instructions: SERVER_INSTRUCTIONS,
      tools: TOOLS.map((tool) => tool.name),
    });
  }
  if (request.method === "DELETE") {
    const id = sessionIdFrom(request);
    if (id) sessions().delete(id);
    return json({ ok: true });
  }
  if (request.method !== "POST") return json({ error: "method not allowed" }, 405);

  let text = "";
  try {
    text = await request.text();
  } catch {
    return json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, 400);
  }
  if (text.length > 520_000) {
    return json({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Body too large" } }, 400);
  }
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, 400);
  }
  if (Array.isArray(body)) {
    const responses = [];
    for (const item of body.slice(0, 16)) {
      const response = await respond(item as Rpc, request);
      if (response) responses.push(await response.json());
    }
    return json(responses);
  }
  const response = await respond(body as Rpc, request);
  if (!response) return new Response(null, { status: 202, headers: cors });
  return response;
}
