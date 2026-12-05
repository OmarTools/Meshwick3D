#!/usr/bin/env node
/**
 * Speak MCP over stdio, in front of a running Meshwick server.
 *
 * Meshwick serves MCP over streamable HTTP, which most modern clients speak and
 * some do not. This bridge reads newline-delimited JSON-RPC on stdin, forwards each
 * message to the HTTP endpoint, and writes the answers back on stdout, keeping the
 * `mcp-session-id` the server issues so the whole conversation stays in one scene.
 *
 *   node bin/meshwick-mcp.mjs [http://127.0.0.1:8080/api/mcp]
 *
 * `MESHWICK_URL` sets the target instead of the argument. Nothing here imports the
 * app: the bridge needs only Node, so it can sit in front of any running instance.
 * Diagnostics go to stderr; stdout carries protocol messages only.
 */

import { createInterface } from "node:readline";

const target =
  process.env.MESHWICK_URL?.trim() || process.argv[2]?.trim() || "http://127.0.0.1:8080/api/mcp";
let sessionId = process.env.MESHWICK_SESSION?.trim() || null;

const send = (value) => process.stdout.write(JSON.stringify(value) + "\n");
const fail = (id, message, code = -32603) => send({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });

/** A streamable endpoint may answer with SSE frames; the payload is in the data lines. */
function readPayload(text) {
  const trimmed = text.trim();
  if (!trimmed) return null;
  if (!trimmed.startsWith("data:") && !trimmed.startsWith("event:")) return JSON.parse(trimmed);
  const events = trimmed
    .split(/\r?\n/)
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice(5).trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line));
  return events.at(-1) ?? null;
}

async function forward(line) {
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    return fail(null, "stdio bridge received invalid JSON", -32700);
  }
  const id = message && typeof message === "object" ? message.id : undefined;
  try {
    const response = await fetch(target, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        ...(sessionId ? { "mcp-session-id": sessionId } : {}),
      },
      body: JSON.stringify(message),
    });
    const issued = response.headers.get("mcp-session-id");
    if (issued) sessionId = issued;
    const payload = readPayload(await response.text());
    if (payload) send(payload);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    process.stderr.write(`meshwick-mcp: ${detail}\n`);
    if (id !== undefined && id !== null) fail(id, `stdio bridge could not reach ${target}: ${detail}`);
  }
}

process.stderr.write(`meshwick-mcp: forwarding stdio to ${target}\n`);

// One message at a time, so a reply can never overtake the call it belongs to.
let queue = Promise.resolve();
const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
input.on("line", (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  queue = queue.then(() => forward(trimmed));
});
input.on("close", () => {
  void queue.finally(() => process.exit(process.exitCode ?? 0));
});
