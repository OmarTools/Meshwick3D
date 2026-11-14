import { createFileRoute } from "@tanstack/react-router";
import { checkOrigin } from "@/lib/meshwick/origin";
import { deleteProject, listProjects, loadProject, saveProject } from "@/lib/meshwick/projects.server";

const MAX_BODY = 3_000_000;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

/** Cross-origin pages must not read or change projects on a local server (see origin.ts). */
function blocked(request: Request): Response | null {
  return checkOrigin(request).ok ? null : json({ error: "origin not allowed" }, 403);
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : "Project storage failed";
}

export const Route = createFileRoute("/api/projects")({
  server: {
    handlers: {
      GET: async ({ request }: { request: Request }) => {
        const denied = blocked(request);
        if (denied) return denied;
        try {
          const id = new URL(request.url).searchParams.get("id");
          if (id) {
            const project = await loadProject(id);
            return project ? json({ project }) : json({ error: "project not found" }, 404);
          }
          return json({ projects: await listProjects() });
        } catch (error) {
          return json({ error: messageOf(error) }, 500);
        }
      },
      POST: async ({ request }: { request: Request }) => {
        const denied = blocked(request);
        if (denied) return denied;
        try {
          const text = await request.text();
          if (text.length > MAX_BODY) return json({ error: "scene is too large to save" }, 413);
          const body = JSON.parse(text) as { id?: unknown; name?: unknown; scene?: unknown };
          if (!body || typeof body !== "object" || !body.scene || typeof body.scene !== "object") {
            return json({ error: "scene is required" }, 400);
          }
          const project = await saveProject({
            id: typeof body.id === "string" ? body.id : undefined,
            name: typeof body.name === "string" ? body.name : undefined,
            scene: body.scene,
          });
          return json({ project });
        } catch (error) {
          return json({ error: messageOf(error) }, 400);
        }
      },
      DELETE: async ({ request }: { request: Request }) => {
        const denied = blocked(request);
        if (denied) return denied;
        try {
          const id = new URL(request.url).searchParams.get("id");
          if (!id) return json({ error: "id is required" }, 400);
          const deleted = await deleteProject(id);
          return deleted ? json({ deleted: true }) : json({ error: "project not found" }, 404);
        } catch (error) {
          return json({ error: messageOf(error) }, 500);
        }
      },
    },
  },
});
