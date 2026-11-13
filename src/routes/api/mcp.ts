import { createFileRoute } from "@tanstack/react-router";
import { handleMcp } from "@/lib/meshwick/mcp";

const handle = ({ request }: { request: Request }) => handleMcp(request);

export const Route = createFileRoute("/api/mcp")({
  server: {
    handlers: {
      GET: handle,
      POST: handle,
      DELETE: handle,
      OPTIONS: () =>
        new Response(null, {
          status: 204,
          headers: {
            "access-control-allow-origin": "*",
            "access-control-allow-headers": "content-type, mcp-session-id, mcp-protocol-version, accept",
            "access-control-allow-methods": "GET, POST, DELETE, OPTIONS",
          },
        }),
    },
  },
});
