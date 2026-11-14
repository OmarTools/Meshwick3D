import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { getSql } from "@/lib/db";
import type { ProjectSummary, StoredProject } from "./projects";
import { sanitizeScene, type SceneDoc } from "./types";

export class ProjectStoreError extends Error {
  name = "ProjectStoreError";
}

const MAX_PROJECTS = 60;

/**
 * The file store is read, changed, and rewritten as one document, so two saves
 * running at once (an agent and the studio autosave) would lose one of them.
 * Run every read-modify-write one after another.
 */
let writeChain: Promise<unknown> = Promise.resolve();
function exclusive<T>(task: () => Promise<T>): Promise<T> {
  const run = writeChain.then(task, task);
  writeChain = run.catch(() => undefined);
  return run;
}
const ID_PATTERN = /^[a-zA-Z0-9_-]{3,64}$/;
const hasDatabase = Boolean(process.env.DATABASE_URL?.trim());
const DATA_DIR = process.env.MESHWICK_DATA_DIR?.trim() || process.env.KILN_DATA_DIR?.trim() || join(process.cwd(), ".meshwick");
const STORE_FILE = join(DATA_DIR, "projects.json");
const LEGACY_DATA_DIR = process.env.KILN_DATA_DIR?.trim() || join(process.cwd(), ".kiln");
const LEGACY_STORE_FILE = join(LEGACY_DATA_DIR, "projects.json");

type FileProject = { id: string; name: string; scene: SceneDoc; updatedAt: string };
type FileStore = { projects: FileProject[] };

type Row = {
  id: string;
  name: string;
  nodes: number;
  environment: string | null;
  updated_at: Date | string;
  scene?: unknown;
};

function newId(): string {
  const random = typeof crypto.randomUUID === "function" ? crypto.randomUUID().replace(/-/g, "").slice(0, 16) : Math.random().toString(36).slice(2, 18);
  return `p${random}`;
}

function iso(value: Date | string | null | undefined): string {
  if (value instanceof Date) return value.toISOString();
  return typeof value === "string" ? value : "";
}

function sceneFrom(value: unknown): SceneDoc | null {
  if (!value) return null;
  try {
    const parsed = typeof value === "string" ? JSON.parse(value) : value;
    if (!parsed || typeof parsed !== "object") return null;
    return sanitizeScene(parsed);
  } catch {
    return null;
  }
}

/** Just enough of a stored scene to build a summary. Not a valid SceneDoc; never hand it to the studio. */
function lightScene(value: unknown): SceneDoc | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as { nodes?: unknown; environment?: unknown };
  return { nodes: Array.isArray(raw.nodes) ? raw.nodes : [], environment: typeof raw.environment === "string" ? raw.environment : "studio" } as unknown as SceneDoc;
}

function summary(project: FileProject): ProjectSummary {
  return {
    id: project.id,
    name: project.name,
    nodes: project.scene.nodes.length,
    environment: project.scene.environment,
    updatedAt: project.updatedAt,
  };
}

function rowSummary(row: Row): ProjectSummary {
  return {
    id: row.id,
    name: row.name,
    nodes: Number(row.nodes) || 0,
    environment: row.environment ?? "studio",
    updatedAt: iso(row.updated_at),
  };
}

function requireId(value: string): string {
  if (!ID_PATTERN.test(value)) {
    throw new ProjectStoreError("project id must be 3–64 letters, numbers, _ or -");
  }
  return value;
}

/**
 * `full: false` skips scene sanitising, which is all a listing needs to skip:
 * it only reads the node count and environment, and sanitising up to 60 scenes
 * of several megabytes each on every list call is wasted work.
 */
async function readFileStore(full = true): Promise<FileStore> {
  // Read the old .kiln store as a one-time fallback so an upgrade keeps projects.
  for (const file of [STORE_FILE, LEGACY_STORE_FILE]) {
    let raw: string;
    try {
      raw = await readFile(file, "utf8");
    } catch {
      continue; // A missing store is an empty store.
    }
    let parsed: { projects?: unknown };
    try {
      parsed = JSON.parse(raw) as { projects?: unknown };
    } catch {
      // Never treat a damaged store as empty: the next save would overwrite it for good.
      // Move it aside so the data can still be recovered by hand.
      await rename(file, `${file}.corrupt-${Date.now()}`).catch(() => {});
      continue;
    }
    const projects: FileProject[] = [];
    if (Array.isArray(parsed?.projects)) {
      for (const item of parsed.projects) {
        if (!item || typeof item !== "object") continue;
        const rawProject = item as Partial<FileProject>;
        if (typeof rawProject.id !== "string" || !ID_PATTERN.test(rawProject.id)) continue;
        const scene = full ? sceneFrom(rawProject.scene) : lightScene(rawProject.scene);
        if (!scene) continue;
        projects.push({
          id: rawProject.id,
          name: typeof rawProject.name === "string" && rawProject.name.trim() ? rawProject.name.trim().slice(0, 48) : "Untitled",
          scene,
          updatedAt: typeof rawProject.updatedAt === "string" ? rawProject.updatedAt : "",
        });
      }
    }
    return { projects };
  }
  return { projects: [] };
}

async function writeFileStore(store: FileStore): Promise<void> {
  const temp = `${STORE_FILE}.${process.pid}.${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}.tmp`;
  try {
    await mkdir(DATA_DIR, { recursive: true });
    await writeFile(temp, JSON.stringify(store), "utf8");
    try {
      await rename(temp, STORE_FILE);
    } catch {
      // Windows refuses to rename over an existing file.
      await rm(STORE_FILE, { force: true });
      await rename(temp, STORE_FILE);
    }
  } catch (error) {
    await rm(temp, { force: true }).catch(() => {});
    const reason = error instanceof Error ? error.message : String(error);
    throw new ProjectStoreError(`Cannot write project storage at ${STORE_FILE}: ${reason}. Set DATABASE_URL for database-backed saves.`);
  }
}

export async function listProjects(): Promise<ProjectSummary[]> {
  if (!hasDatabase) {
    const store = await readFileStore(false);
    return store.projects
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, MAX_PROJECTS)
      .map(summary);
  }
  const sql = await getSql();
  const rows = await sql.query<Row>(
    `select id, name, jsonb_array_length(coalesce(scene->'nodes', '[]'::jsonb)) as nodes,
            coalesce(scene->>'environment', 'studio') as environment, updated_at
       from meshwick_projects
      order by updated_at desc
      limit $1`,
    [MAX_PROJECTS],
  );
  return rows.map(rowSummary);
}

export async function saveProject(input: { id?: string; name?: string; scene: unknown }): Promise<ProjectSummary> {
  const scene = sanitizeScene(input.scene);
  const id = input.id?.trim() ? requireId(input.id.trim()) : newId();
  const name = (input.name?.trim() || scene.name || "Untitled").slice(0, 48);
  const updatedAt = new Date().toISOString();

  if (hasDatabase) {
    const sql = await getSql();
    // Match the file store's cap so a world-writable table cannot be filled without limit.
    const existing = await sql.query<{ id: string }>("select id from meshwick_projects where id = $1", [id]);
    if (!existing.length) {
      const counted = await sql.query<{ total: number }>("select count(*) as total from meshwick_projects");
      if (Number(counted[0]?.total ?? 0) >= MAX_PROJECTS) throw new ProjectStoreError(`project limit reached (${MAX_PROJECTS})`);
    }
    const rows = await sql.query<Row>(
      `insert into meshwick_projects (id, name, scene, updated_at)
       values ($1, $2, $3::jsonb, now())
       on conflict (id) do update set name = excluded.name, scene = excluded.scene, updated_at = now()
       returning id, name, jsonb_array_length(coalesce(scene->'nodes', '[]'::jsonb)) as nodes,
                 coalesce(scene->>'environment', 'studio') as environment, updated_at`,
      [id, name, JSON.stringify(scene)],
    );
    return rows[0] ? rowSummary(rows[0]) : { id, name, nodes: scene.nodes.length, environment: scene.environment, updatedAt };
  }

  return exclusive(async () => {
    const store = await readFileStore();
    const index = store.projects.findIndex((project) => project.id === id);
    if (index === -1 && store.projects.length >= MAX_PROJECTS) {
      throw new ProjectStoreError(`project limit reached (${MAX_PROJECTS})`);
    }
    const next: FileProject = { id, name, scene, updatedAt };
    if (index === -1) store.projects.push(next);
    else store.projects[index] = next;
    await writeFileStore(store);
    return summary(next);
  });
}

export async function loadProject(id: string): Promise<StoredProject | null> {
  if (!ID_PATTERN.test(id)) return null;
  if (!hasDatabase) {
    const store = await readFileStore();
    const project = store.projects.find((item) => item.id === id);
    if (!project) return null;
    return { ...summary(project), scene: sanitizeScene(project.scene) };
  }
  const sql = await getSql();
  const rows = await sql.query<Row>(
    `select id, name, scene, updated_at,
            jsonb_array_length(coalesce(scene->'nodes', '[]'::jsonb)) as nodes,
            coalesce(scene->>'environment', 'studio') as environment
       from meshwick_projects
      where id = $1`,
    [id],
  );
  const row = rows[0];
  if (!row) return null;
  const scene = sceneFrom(row.scene);
  if (!scene) return null;
  return { ...rowSummary(row), scene };
}

export async function deleteProject(id: string): Promise<boolean> {
  if (!ID_PATTERN.test(id)) return false;
  if (!hasDatabase) {
    return exclusive(async () => {
      const store = await readFileStore();
      const next = store.projects.filter((project) => project.id !== id);
      if (next.length === store.projects.length) return false;
      await writeFileStore({ projects: next });
      return true;
    });
  }
  const sql = await getSql();
  const rows = await sql.query<{ id: string }>("delete from meshwick_projects where id = $1 returning id", [id]);
  return rows.length > 0;
}
