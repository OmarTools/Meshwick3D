import { createFileRoute } from "@tanstack/react-router";
import { handleMcp } from "@/lib/meshwick/mcp";

const handle = ({ request }: { request: Request }) => handleMcp(request);

// OPTIONS goes through the same handler so preflights get the Origin check too.
export const Route = createFileRoute("/api/mcp")({
  server: {
    handlers: {
      GET: handle,
      POST: handle,
      DELETE: handle,
      OPTIONS: handle,
    },
  },
});
