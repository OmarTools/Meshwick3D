import { createFileRoute } from "@tanstack/react-router";
import {
  ASSET_BYTES_LIMIT,
  ASSET_LIMIT,
  assetLibraryBytes,
  sanitizeAssets,
} from "@/lib/meshwick/assets";
import { readSessionAssets, sessionIdFrom, writeSessionAssets } from "@/lib/meshwick/mcp";
import { checkOrigin } from "@/lib/meshwick/origin";

const MAX_BODY = 7_000_000;
const headers = { "content-type": "application/json", "cache-control": "no-store" };

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers });
}

export const Route = createFileRoute("/api/assets")({
  server: {
    handlers: {
      GET: ({ request }) => {
        if (!checkOrigin(request).ok) return json({ error: "origin not allowed" }, 403);
        const session = sessionIdFrom(request);
        if (!session) return json({ error: "mcp session id is required" }, 400);
        const since = Math.max(0, Math.floor(Number(new URL(request.url).searchParams.get("since")) || 0));
        const current = readSessionAssets(session);
        if (current.rev <= since) return json({ rev: current.rev });
        return json({ rev: current.rev, assets: current.assets });
      },
      POST: async ({ request }) => {
        if (!checkOrigin(request).ok) return json({ error: "origin not allowed" }, 403);
        const session = sessionIdFrom(request);
        if (!session) return json({ error: "mcp session id is required" }, 400);
        let text = "";
        try {
          text = await request.text();
        } catch {
          return json({ error: "could not read the asset body" }, 400);
        }
        if (text.length > MAX_BODY) return json({ error: "asset library body is too large" }, 413);
        let body: unknown;
        try {
          body = JSON.parse(text);
        } catch {
          return json({ error: "invalid JSON" }, 400);
        }
        if (!body || typeof body !== "object") return json({ error: "invalid asset library" }, 400);
        const payload = body as { assets?: unknown; rev?: unknown };
        if (!Array.isArray(payload.assets)) return json({ error: "assets must be an array" }, 400);
        if (payload.assets.length > ASSET_LIMIT) return json({ error: `the library is limited to ${ASSET_LIMIT} assets` }, 400);
        const assets = sanitizeAssets(payload.assets);
        if (assetLibraryBytes(assets) > ASSET_BYTES_LIMIT) return json({ error: "asset library is too large" }, 413);
        const rev =
          typeof payload.rev === "number" && Number.isFinite(payload.rev) && payload.rev > 0
            ? Math.floor(payload.rev)
            : Date.now();
        const current = writeSessionAssets(session, assets, rev);
        return json(current);
      },
    },
  },
});
