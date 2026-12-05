import { turntableCameras } from "./camera";
import { READ_ONLY_TOOL_NAMES, SERVER_INSTRUCTIONS, TOOLS, catalogResource, toolAnnotations, toolTitle } from "./catalog";
import { ASSET_TOOL_NAMES, applyAssetTool, assetSummary, sanitizeAssets, type PrefabAsset } from "./assets";
import { applyBooleanTool, applyTool } from "./ops";
import { activityView, addActivity, argsSummary, createActivity, nextActivityId, type ActivityEntry } from "./activity";
import { applyCors, checkOrigin, forbiddenOrigin } from "./origin";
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

type Bucket = { scene: SceneDoc; assets: PrefabAsset[]; assetRev: number; touched: number; shot?: Shot; lookAt?: number; reel?: Reel; rev: number; activity: ActivityEntry[]; activityRev: number };

const globalRef = globalThis as typeof globalThis & { __meshwickSessions?: Map<string, Bucket> };

const SESSION_TTL_MS = 30 * 60 * 1000;
const MAX_SESSIONS = 60;
const MAX_FRAME_CHARS = 340_000;
/** The studio pushes the whole scene on every sync, and scenes may embed images and imported models, so this matches the project-save limit rather than a tiny cap. */
const MAX_BODY_BYTES = 4_000_000;
const MAX_BATCH = 16;

function sessions(): Map<string, Bucket> {
  globalRef.__meshwickSessions ??= new Map();
  return globalRef.__meshwickSessions;
}

/** Drop expired sessions, then evict the least recently used until the cap holds. */
function prune(keep?: string) {
  const map = sessions();
  const now = Date.now();
  for (const [key, bucket] of map) {
    if (key !== keep && now - bucket.touched > SESSION_TTL_MS) map.delete(key);
  }
  if (map.size <= MAX_SESSIONS) return;
  const oldest = [...map.entries()].filter(([key]) => key !== keep).sort((a, b) => a[1].touched - b[1].touched);
  for (const [key] of oldest) {
    if (map.size <= MAX_SESSIONS) break;
    map.delete(key);
  }
}

/** Every write goes through here so no code path can grow the map without bound. */
function put(id: string, bucket: Bucket) {
  sessions().set(id, bucket);
  prune(id);
}

/** Viewport frames are untrusted input that is later handed to a model as an image: accept only JPEG base64. */
function isJpegBase64(image: string): boolean {
  return image.length > 80 && image.length < MAX_FRAME_CHARS && image.startsWith("/9j/") && /^[A-Za-z0-9+/]+={0,2}$/.test(image);
}

function touch(
  id: string,
  scene: SceneDoc,
  look = false,
  mutates = false,
  nextAssets?: PrefabAsset[],
  assetMutates = false,
) {
  const prev = sessions().get(id);
  put(id, {
    scene,
    assets: nextAssets ?? prev?.assets ?? [],
    assetRev: assetMutates ? Math.max(Date.now(), (prev?.assetRev ?? 0) + 1) : prev?.assetRev ?? 0,
    touched: Date.now(),
    shot: prev?.shot,
    lookAt: look ? Date.now() : prev?.lookAt,
    reel: prev?.reel,
    rev: (prev?.rev ?? 0) + (mutates ? 1 : 0),
    activity: prev?.activity ?? [],
    activityRev: prev?.activityRev ?? 0,
  });
}

/** Create or revive the bucket for a client-supplied or freshly issued session. */
function ensureSession(id: string): Bucket {
  const existing = sessions().get(id);
  if (existing && Date.now() - existing.touched <= SESSION_TTL_MS) {
    existing.touched = Date.now();
    return existing;
  }
  const next: Bucket = { scene: defaultScene(), assets: [], assetRev: 0, touched: Date.now(), rev: 0, activity: [], activityRev: 0 };
  put(id, next);
  return next;
}

function newSessionId(): string {
  // The id is the only secret guarding a live session, so use 128 bits of CSPRNG output.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return `k${Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

function loadSession(id: string | null): SceneDoc | null {
  if (!id) return null;
  const bucket = sessions().get(id);
  if (!bucket) return null;
  if (Date.now() - bucket.touched > SESSION_TTL_MS) {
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

type Dispatched = { body: unknown; scene: SceneDoc | null; before?: SceneDoc | null; look?: boolean; mutates?: boolean; assets?: PrefabAsset[]; assetMutates?: boolean };

function bodySummary(body: unknown): string {
  if (!body || typeof body !== "object") return "";
  const structured = (body as { structuredContent?: { summary?: unknown } }).structuredContent;
  if (structured && typeof structured.summary === "string") return structured.summary;
  const content = (body as { content?: Array<{ text?: unknown }> }).content;
  const first = content?.[0];
  return first && typeof first.text === "string" ? first.text : "";
}

/** Say so when a supplied session id no longer exists, so an agent does not believe it is editing earlier work. */
function withNote(body: ReturnType<typeof toolResult>, note: string | null) {
  if (!note) return body;
  const first = body.content[0];
  if (first && first.type === "text") first.text = `${note} ${first.text}`;
  return body;
}

async function dispatch(msg: Rpc, session: SceneDoc | null, sessionId: string | null): Promise<Dispatched | null> {
  const id = msg.id;
  const method = msg.method ?? "";
  const params = msg.params ?? {};
  if (method === "notifications/meshwick_frame") {
    const image = typeof params.image === "string" ? params.image : "";
    const width = Math.round(Number(params.width) || 0);
    const height = Math.round(Number(params.height) || 0);
    if (sessionId && isJpegBase64(image)) {
      const prev = sessions().get(sessionId);
      const shot: Shot = { at: Date.now(), mimeType: "image/jpeg", data: image, width, height };
      put(sessionId, { scene: prev?.scene ?? session ?? defaultScene(), assets: prev?.assets ?? [], assetRev: prev?.assetRev ?? 0, touched: Date.now(), shot, lookAt: prev?.lookAt, reel: prev?.reel, rev: prev?.rev ?? 0, activity: prev?.activity ?? [], activityRev: prev?.activityRev ?? 0 });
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
    if (!reel || reel.token !== token || reel.steps[reel.index] !== step || !isJpegBase64(image)) return null;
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
    const clientActivityRev =
      typeof params.activityRev === "number" && Number.isFinite(params.activityRev) ? Math.max(0, Math.floor(params.activityRev)) : null;
    const incoming = params.scene && typeof params.scene === "object" ? sanitizeScene(params.scene) : null;
    let accepted = false;
    if (sessionId && !bucket) {
      bucket = { scene: incoming ?? session ?? defaultScene(), assets: [], assetRev: 0, touched: Date.now(), rev: incoming ? 1 : 0, activity: [], activityRev: 0 };
      put(sessionId, bucket);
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
    const activityRev = bucket?.activityRev ?? 0;
    const activity =
      clientActivityRev === null || clientActivityRev !== activityRev
        ? activityView(bucket?.activity ?? [])
        : undefined;
    // Only hand a scene back when the agent/server side is ahead of the tab.
    const adopt =
      !accepted && bucket && (clientRev === null ? bucket.rev > 0 : bucket.rev > clientRev) ? bucket.scene : null;
    const sync = { rev, activityRev, ...(activity ? { activity } : {}), ...(adopt ? { scene: adopt } : {}) };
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
    return { scene: session, body: { tools: TOOLS.map((tool) => ({ name: tool.name, title: toolTitle(tool.name), description: tool.description, inputSchema: tool.inputSchema, annotations: toolAnnotations(tool.name) })) } };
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
    let text: string | null = null;
    if (uri === "meshwick://guide") text = SERVER_INSTRUCTIONS;
    if (uri === "meshwick://catalog") text = JSON.stringify(catalogResource(), null, 2);
    if (uri === "meshwick://recipes") {
      text = JSON.stringify(
        RECIPES.map((id) => {
          const recipe = buildRecipe(id);
          return { id, ...recipe, nodes: undefined, lights: undefined, nodeCount: recipe.nodes.length };
        }),
      );
    }
    if (uri === "meshwick://scene") text = describeScene(session ?? defaultScene());
    if (uri === "meshwick://assets") {
      const bucket = sessionId ? sessions().get(sessionId) : undefined;
      text = JSON.stringify((bucket?.assets ?? []).map(assetSummary), null, 2);
    }
    if (text === null) return { scene: session, body: { __error: true, id, code: -32002, message: `Resource not found: ${uri}` } };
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
    if (params.name !== "prop_brief") return { scene: session, body: { __error: true, id, code: -32602, message: `Unknown prompt: ${String(params.name ?? "")}` } };
    const rawBrief = (params.arguments as { brief?: unknown } | undefined)?.brief;
    const brief = typeof rawBrief === "string" ? rawBrief.replace(/\s+/g, " ").trim().slice(0, 500) : "";
    if (!brief) return { scene: session, body: { __error: true, id, code: -32602, message: "Missing required argument: brief" } };
    return {
      scene: session,
      body: {
        description: "Meshwick prop brief",
        messages: [
          {
            role: "user",
            content: {
              type: "text",
              text: `Build ${JSON.stringify(brief)} with meshwick_compose. Prefer kits. Y-up, base positions on y=0, stay inside x/z -6..6. Return the tool call only.`,
            },
          },
        ],
      },
    };
  }
  if (method === "tools/call") {
    const name = String(params.name ?? "");
    const rawArgs = params.arguments;
    if (rawArgs !== undefined && rawArgs !== null && (typeof rawArgs !== "object" || Array.isArray(rawArgs))) {
      return { scene: session, body: { __error: true, id, code: -32602, message: "arguments must be an object" } };
    }
    const args = (rawArgs ?? {}) as Record<string, unknown>;
    const known = TOOLS.some((tool) => tool.name === name);
    if (!known) {
      return { scene: session, body: toolResult(session ?? defaultScene(), `Unknown tool ${name}`, true) };
    }
    const lostSession = Boolean(sessionId) && !session && !(args.scene && typeof args.scene === "object") && name !== "meshwick_load_scene";
    const sessionNote = lostSession
      ? `Session ${sessionId} was not found or had expired, so this call started from an empty scene. Pass scene to keep working statelessly.`
      : null;
    const base = name === "meshwick_load_scene" ? (session ?? defaultScene()) : baseScene(args, session);
    const stripped = { ...args };
    if (name !== "meshwick_load_scene") delete stripped.scene;

    if (name === "meshwick_activity") {
      const bucket = sessionId ? sessions().get(sessionId) : undefined;
      const entries = bucket?.activity ?? [];
      const note = entries.length ? entries.length + " recorded agent calls" : "No agent activity recorded yet.";
      const body = toolResult(session ?? defaultScene(), note);
      const structured = body.structuredContent as Record<string, unknown>;
      structured.activity = activityView(entries);
      structured.activityRev = bucket?.activityRev ?? 0;
      return { scene: session, before: session, body };
    }

    if (name === "meshwick_revert_activity") {
      const activityId = typeof args.id === "string" ? args.id.trim() : "";
      const bucket = sessionId ? sessions().get(sessionId) : undefined;
      const entry = bucket?.activity.find((item) => item.id === activityId);
      if (!bucket || !entry) return { scene: base, before: base, body: toolResult(base, "activity entry not found", true) };
      if (!entry.before) {
        return {
          scene: base,
          before: base,
          body: toolResult(base, entry.revertNote ?? "this activity entry has no retained scene snapshot", true),
        };
      }
      const restored = entry.before;
      const body = toolResult(restored, "reverted " + entry.tool + " (" + entry.id + ")");
      const structured = body.structuredContent as Record<string, unknown>;
      structured.reverted = entry.id;
      structured.activity = activityView(bucket.activity);
      structured.activityRev = bucket.activityRev;
      return { scene: restored, before: base, body, look: true, mutates: true };
    }

    try {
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
          before: base,
          body: withNote(body as ReturnType<typeof toolResult>, sessionNote),
          look: name === "meshwick_add_asset" && assetResult.ok !== false,
          mutates: name === "meshwick_add_asset" && assetResult.ok !== false,
          assets: assetResult.assets,
          assetMutates: assetResult.assetMutates === true,
        };
      }
      const result = name === "meshwick_boolean" ? await applyBooleanTool(base, stripped) : applyTool(base, name, stripped);
      // Anything not declared read-only counts as a mutation, so a tool added later syncs to the open studio
      // by default instead of being reverted by the tab's next push.
      const readOnly = READ_ONLY_TOOL_NAMES.has(name);
      const changes = !readOnly && result.ok !== false;
      const body = withNote(toolResult(result.scene, result.note, result.ok === false), sessionNote);
      if (result.steps) (body.structuredContent as Record<string, unknown>).compose = result.steps;
      return { scene: result.scene, before: base, body, look: !readOnly, mutates: changes };
    } catch (error) {
      const reason = error instanceof Error ? error.message : "unexpected error";
      return { scene: session, before: base, body: toolResult(session ?? defaultScene(), `${name} failed: ${reason}`, true) };
    }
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
    const prev = sessions().get(sessionId);
    put(sessionId, { scene, assets: prev?.assets ?? [], assetRev: prev?.assetRev ?? 0, touched: Date.now(), shot: prev?.shot, lookAt: prev?.lookAt, reel, rev: prev?.rev ?? 0, activity: prev?.activity ?? [], activityRev: prev?.activityRev ?? 0 });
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
      const scene = args.scene && typeof args.scene === "object" ? sanitizeScene(args.scene) : loadSession(sessionId);
      if (!scene) {
        return errorText("Nothing to save: there is no live session scene. Pass scene, or connect with a session id so the studio scene is available.");
      }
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
      if (sessionId) touch(sessionId, scene, true, true);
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
  if (!bucket || Date.now() - bucket.touched > SESSION_TTL_MS) {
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

function invalidRequest(message: string, id: unknown = null): Response {
  return json({ jsonrpc: "2.0", id: id ?? null, error: { code: -32600, message } }, 400);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isRpcObject(value: unknown): value is Rpc {
  return isPlainObject(value);
}

/** Returns a Response for requests, or null when the message needs no reply (notifications, client responses). */
async function respond(msg: Rpc, request: Request): Promise<Response | null> {
  const hasId = msg.id !== undefined && msg.id !== null;
  if (typeof msg.method !== "string") {
    // A JSON-RPC response from the client, or junk. Neither expects an answer.
    return hasId && !("result" in msg) && !("error" in msg) ? invalidRequest("method must be a string", msg.id) : null;
  }
  if (hasId && typeof msg.id !== "string" && typeof msg.id !== "number") return invalidRequest("id must be a string or number");
  const params: Record<string, unknown> = isPlainObject(msg.params) ? msg.params : {};
  const message: Rpc = { ...msg, params };
  const sessionId = sessionIdFrom(request);
  if (message.method === "tools/call" && hasId) {
    const toolName = String(params.name ?? "");
    if (toolName === "meshwick_screenshot") return shotResponse(message, request);
    if (toolName === "meshwick_turntable") return turntableResponse(message, request);
  }
  const projectResponse = await projectToolResponse(message, request);
  if (projectResponse) return projectResponse;
  if (!hasId) {
    // Notifications get no reply, but they still run (the studio streams frames this way).
    await dispatch(message, loadSession(sessionId), sessionId);
    return null;
  }
  const activeId = sessionId ?? (message.method === "initialize" ? newSessionId() : null);
  if (activeId && message.method === "initialize") ensureSession(activeId);
  const session = loadSession(activeId);
  const revBefore = activeId ? sessions().get(activeId)?.rev ?? 0 : 0;
  const started = Date.now();
  const result = await dispatch(message, session, activeId);
  const durationMs = Date.now() - started;
  // A request that dispatch treats as a notification still needs an answer when it carried an id.
  if (!result) return ok(message.id, {}, activeId);
  if (activeId && result.scene && message.method !== "initialize") {
    touch(activeId, result.scene, Boolean(result.look), Boolean(result.mutates), result.assets, Boolean(result.assetMutates));
    if (message.method === "tools/call") {
      const bucket = sessions().get(activeId);
      if (bucket) {
        const body = result.body as { isError?: boolean };
        const rawArgs = params.arguments;
        const args = rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs) ? (rawArgs as Record<string, unknown>) : {};
        bucket.activity = addActivity(
          bucket.activity,
          createActivity({
            id: nextActivityId(bucket.activity),
            tool: String(params.name ?? "unknown"),
            args: argsSummary(args),
            status: body.isError === true ? "error" : "ok",
            durationMs,
            summary: bodySummary(result.body) || "No summary",
            mutates: Boolean(result.mutates),
            revBefore,
            revAfter: bucket.rev,
            before: result.before ?? null,
          }),
        );
        bucket.activityRev += 1;
        // The trace is the replayable copy: exact arguments, in order, with the
        // session reduced to a hash. Best effort, so it never affects the reply.
        void import("./traces.server")
          .then((traces) =>
            traces.recordTraceCall({
              sessionId: activeId,
              tool: String(params.name ?? "unknown"),
              args,
              status: body.isError === true ? "error" : "ok",
              durationMs,
              summary: bodySummary(result.body) || "No summary",
            }),
          )
          .catch(() => {});
      }
    }
  }
  const body = result.body as { __error?: boolean; id?: unknown; code?: number; message?: string };
  if (body && body.__error) return fail(message.id, body.code ?? -32601, body.message ?? "error", activeId);
  return ok(message.id, result.body, activeId);
}

/** Read a request body without buffering more than `limit` bytes. Returns null when it is too large. */
async function readBody(request: Request, limit: number): Promise<string | null> {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > limit) return null;
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(merged);
}

async function handleMcpRequest(request: Request): Promise<Response> {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (request.method === "GET") {
    // The transport allows a GET to open an SSE stream. This server has none, so a client asking for
    // one must get 405 rather than a JSON body it cannot parse as a stream.
    if ((request.headers.get("accept") ?? "").includes("text/event-stream")) {
      return new Response(null, { status: 405, headers: { ...cors, allow: "POST, DELETE, OPTIONS" } });
    }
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

  let text: string | null = "";
  try {
    text = await readBody(request, MAX_BODY_BYTES);
  } catch {
    return json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, 400);
  }
  if (text === null) {
    return json({ jsonrpc: "2.0", id: null, error: { code: -32600, message: `Body too large (limit ${MAX_BODY_BYTES} bytes)` } }, 413);
  }
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, 400);
  }
  if (Array.isArray(body)) {
    if (!body.length) return invalidRequest("Empty batch");
    if (body.length > MAX_BATCH) return invalidRequest(`Batch too large (limit ${MAX_BATCH})`);
    const responses: unknown[] = [];
    for (const item of body) {
      if (!isRpcObject(item)) {
        responses.push({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid Request" } });
        continue;
      }
      const response = await respond(item, request);
      if (response) responses.push(await response.json());
    }
    // A batch of only notifications has nothing to return.
    return responses.length ? json(responses) : new Response(null, { status: 202, headers: cors });
  }
  if (!isRpcObject(body)) return invalidRequest("Invalid Request");
  const response = await respond(body, request);
  return response ?? new Response(null, { status: 202, headers: cors });
}

export async function handleMcp(request: Request): Promise<Response> {
  const verdict = checkOrigin(request);
  if (!verdict.ok) return forbiddenOrigin();
  try {
    return applyCors(await handleMcpRequest(request), verdict);
  } catch (error) {
    // Last line of defence: a bug in one tool must come back as a JSON-RPC error, never a bare 500 page.
    const message = error instanceof Error ? error.message : "Internal error";
    return applyCors(json({ jsonrpc: "2.0", id: null, error: { code: -32603, message: `Internal error: ${message}` } }, 500), verdict);
  }
}
