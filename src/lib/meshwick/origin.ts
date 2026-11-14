/**
 * Origin validation for the MCP endpoint and the REST routes beside it.
 *
 * The MCP transport spec asks servers to validate `Origin` so a web page the
 * user happens to visit cannot drive a server running on their own machine
 * (CSRF and DNS rebinding). Without this, any page could call
 * `http://localhost:8080/api/mcp` with `meshwick_list_projects` or
 * `meshwick_delete_project`, because the endpoint answered every preflight with
 * `access-control-allow-origin: *`.
 *
 * The check is deliberately narrow so it cannot break a deployment:
 *
 * - No `Origin` header (curl, Claude Desktop, Cursor, server-side connectors):
 *   always allowed. Those clients are not a browser attack vector.
 * - Same-origin requests (the studio talking to its own server): allowed.
 * - Enforcement only applies in "local mode": the request reached the server
 *   directly through a loopback address, a bare IP, or a `.local`/`.localhost`
 *   name, with no proxy headers. Deployed apps and proxied previews are not
 *   local mode and keep the previous open behaviour.
 * - In local mode, loopback origins on any port are allowed (MCP Inspector and
 *   other local tools). Anything else needs `MESHWICK_ALLOWED_ORIGINS`.
 *
 * `MESHWICK_ALLOWED_ORIGINS` is a comma-separated list of origins, or `*` to
 * turn the check off entirely.
 */

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "0.0.0.0"]);

export type OriginVerdict = {
  ok: boolean;
  /** Value for `access-control-allow-origin`. */
  allowOrigin: string;
  /** True when the header echoes a specific origin and responses must `vary: origin`. */
  vary: boolean;
};

function hostnameOf(hostHeader: string): string {
  const host = hostHeader.trim().toLowerCase();
  if (host.startsWith("[")) {
    const end = host.indexOf("]");
    return end === -1 ? host : host.slice(1, end);
  }
  const colon = host.lastIndexOf(":");
  return colon !== -1 && host.indexOf(":") === colon ? host.slice(0, colon) : host;
}

function isLoopback(hostname: string): boolean {
  return LOOPBACK_HOSTS.has(hostname) || hostname.endsWith(".localhost");
}

/** A request that reached this server directly, rather than through a proxy or a public domain. */
function isLocalDirect(request: Request): boolean {
  const headers = request.headers;
  if (
    headers.get("x-forwarded-for") ||
    headers.get("x-forwarded-host") ||
    headers.get("forwarded") ||
    headers.get("via")
  )
    return false;
  const hostname = hostnameOf(headers.get("host") ?? new URL(request.url).host);
  if (!hostname) return false;
  if (isLoopback(hostname) || hostname.endsWith(".local")) return true;
  // Bare IP literals (LAN addresses) are not a public deployment either.
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(hostname) || hostname.includes(":");
}

function configuredOrigins(): string[] {
  const raw = typeof process !== "undefined" ? process.env.MESHWICK_ALLOWED_ORIGINS : undefined;
  return (raw ?? "")
    .split(",")
    .map((item) => item.trim().replace(/\/+$/, "").toLowerCase())
    .filter(Boolean);
}

const OPEN: OriginVerdict = { ok: true, allowOrigin: "*", vary: false };

export function checkOrigin(request: Request): OriginVerdict {
  const origin = request.headers.get("origin");
  if (!origin) return OPEN;

  const allowed = configuredOrigins();
  if (allowed.includes("*")) return OPEN;
  const echo: OriginVerdict = { ok: true, allowOrigin: origin, vary: true };
  if (allowed.includes(origin.trim().replace(/\/+$/, "").toLowerCase())) return echo;

  let parsed: URL | null = null;
  try {
    parsed = new URL(origin);
  } catch {
    parsed = null;
  }

  const forwarded = request.headers.get("x-forwarded-host");
  const hostHeader = (forwarded ?? request.headers.get("host") ?? new URL(request.url).host)
    .split(",")[0]
    ?.trim()
    .toLowerCase();
  if (parsed && hostHeader && parsed.host.toLowerCase() === hostHeader) return echo;

  if (!isLocalDirect(request)) return echo;
  if (parsed && isLoopback(hostnameOf(parsed.host))) return echo;
  return { ok: false, allowOrigin: "", vary: true };
}

/** Stamp the CORS decision onto a finished response. */
export function applyCors(response: Response, verdict: OriginVerdict): Response {
  if (!verdict.ok) return response;
  response.headers.set("access-control-allow-origin", verdict.allowOrigin);
  if (verdict.vary) response.headers.append("vary", "origin");
  return response;
}

/** A 403 for a browser origin that is not allowed to reach this local server. */
export function forbiddenOrigin(): Response {
  return new Response(
    JSON.stringify({
      jsonrpc: "2.0",
      id: null,
      error: {
        code: -32600,
        message:
          "Origin not allowed. Meshwick only accepts browser requests from itself and from localhost. Set MESHWICK_ALLOWED_ORIGINS to allow another origin.",
      },
    }),
    { status: 403, headers: { "content-type": "application/json", "cache-control": "no-store" } },
  );
}
