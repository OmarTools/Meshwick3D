#!/usr/bin/env node
/**
 * Smoke-test an unpacked Meshwick release folder.
 *
 *   node scripts/release-smoke.mjs <unpacked-release-folder>
 *
 * Starts the package through its launcher in headless mode, loads the studio,
 * then drives one MCP session: build two cubes, union them with the exact
 * Manifold kernel, and save + list a project. Fails on any error or server log
 * line that mentions a problem.
 */

import { spawn, spawnSync } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";

const folder = resolve(process.argv[2] ?? "");
if (
  !folder ||
  !existsSync(join(folder, "start.mjs")) ||
  !existsSync(join(folder, ".output", "server", "index.mjs"))
) {
  console.error("usage: node scripts/release-smoke.mjs <unpacked-release-folder>");
  process.exit(2);
}

const hadDataDir = existsSync(join(folder, ".meshwick"));
let log = "";
const child = spawn(process.execPath, ["start.mjs"], {
  cwd: folder,
  env: { ...process.env, MESHWICK_NO_OPEN: "1" },
  stdio: ["ignore", "pipe", "pipe"],
});
child.stdout.on("data", (chunk) => (log += chunk));
child.stderr.on("data", (chunk) => (log += chunk));

const sleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms));

function killTree() {
  if (child.exitCode !== null) return;
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
  } else {
    child.kill("SIGTERM");
  }
}

function fail(message) {
  console.error(`release smoke failed: ${message}`);
  console.error("--- launcher output ---");
  console.error(log.trim());
  killTree();
  if (!hadDataDir) rmSync(join(folder, ".meshwick"), { recursive: true, force: true });
  process.exit(1);
}

const started = Date.now();
let base = null;
while (Date.now() - started < 60_000) {
  const match = log.match(/Meshwick is starting at (http:\/\/[^\s]+\/)/);
  if (match) {
    base = match[1];
    break;
  }
  if (child.exitCode !== null) fail(`launcher exited early with code ${child.exitCode}`);
  await sleep(200);
}
if (!base) fail("launcher did not print its URL within 60 seconds");

let ready = false;
for (let attempt = 0; attempt < 120; attempt += 1) {
  try {
    const response = await fetch(base);
    if (response.ok) {
      const html = await response.text();
      if (html.toLowerCase().includes("meshwick") && html.includes("<html")) {
        ready = true;
        break;
      }
      fail("studio page answered, but it is not the Meshwick page");
    }
  } catch {
    /* server is still booting */
  }
  if (child.exitCode !== null) fail(`server exited early with code ${child.exitCode}`);
  await sleep(500);
}
if (!ready) fail("studio page did not answer within 60 seconds");

const favicon = await fetch(`${base}favicon.svg`);
if (!favicon.ok) fail(`favicon answered ${favicon.status}`);
console.log(`launcher + studio: ok (${base})`);

let sessionId = null;
async function rpc(method, params, id = 1) {
  const response = await fetch(`${base}api/mcp`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...(sessionId ? { "mcp-session-id": sessionId } : {}),
    },
    body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
  });
  const issued = response.headers.get("mcp-session-id");
  if (issued) sessionId = issued;
  const text = (await response.text()).trim();
  if (!text) throw new Error(`${method} returned an empty body (HTTP ${response.status})`);
  if (text.startsWith("data:") || text.startsWith("event:")) {
    const line = text
      .split(/\r?\n/)
      .filter((item) => item.startsWith("data:"))
      .at(-1);
    return JSON.parse(line.slice(5).trim());
  }
  return JSON.parse(text);
}

async function call(name, args) {
  const out = await rpc("tools/call", { name, arguments: args }, 9);
  if (out.error) throw new Error(`${name}: ${out.error.message}`);
  return out.result ?? out;
}

try {
  await rpc("initialize", {
    protocolVersion: "2025-03-26",
    capabilities: {},
    clientInfo: { name: "meshwick-release-smoke", version: "1" },
  });

  const listed = await rpc("tools/list", {}, 2);
  const tools = listed.result?.tools ?? [];
  if (tools.length < 1 || !tools.some((tool) => tool.name === "meshwick_boolean")) {
    fail("tools/list did not return the expected Meshwick tools");
  }
  console.log(`MCP tools: ok (${tools.length} tools)`);

  const corners = [
    [-0.5, -0.5, -0.5],
    [0.5, -0.5, -0.5],
    [0.5, 0.5, -0.5],
    [-0.5, 0.5, -0.5],
    [-0.5, -0.5, 0.5],
    [0.5, -0.5, 0.5],
    [0.5, 0.5, 0.5],
    [-0.5, 0.5, 0.5],
  ];
  const faces = [
    [0, 3, 2],
    [0, 2, 1],
    [4, 5, 6],
    [4, 6, 7],
    [0, 1, 5],
    [0, 5, 4],
    [3, 7, 6],
    [3, 6, 2],
    [0, 4, 7],
    [0, 7, 3],
    [1, 2, 6],
    [1, 6, 5],
  ];
  const first = await call("meshwick_add_lowpoly", {
    vertices: corners,
    faces,
    position: [-0.25, 0, 0],
  });
  const second = await call("meshwick_add_lowpoly", {
    vertices: corners,
    faces,
    position: [0.25, 0, 0],
  });
  if (first.isError || second.isError) fail("meshwick_add_lowpoly returned an error");
  const scene = second.structuredContent?.scene;
  const [a, b] = (scene?.nodes ?? []).map((node) => node.id);
  if (!a || !b) fail("the MCP session did not keep both nodes");

  const union = await call("meshwick_boolean", { a, b, op: "union", engine: "auto" });
  const unionText = union.content?.[0]?.text ?? "";
  if (union.isError || !unionText.includes("manifold")) {
    fail(`exact boolean did not use the Manifold kernel: ${unionText || "(no text)"}`);
  }
  console.log(`exact boolean: ok (${unionText.trim()})`);

  const saved = await call("meshwick_save_project", { name: "Release smoke" });
  if (saved.isError)
    fail(`meshwick_save_project returned an error: ${saved.content?.[0]?.text ?? ""}`);
  const projects = await call("meshwick_list_projects", {});
  const projectsText = projects.content?.[0]?.text ?? "";
  if (projects.isError || !projectsText.includes("Release smoke")) {
    fail(`saved project is missing from the list: ${projectsText || "(no text)"}`);
  }
  if (!existsSync(join(folder, ".meshwick", "projects.json"))) {
    fail("saved project was not written to .meshwick/projects.json");
  }
  console.log("project store: ok");
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
}

if (/PGLite bootstrap failed|unhandledRejection|Error:/i.test(log))
  fail("server log contains an error");
killTree();
await sleep(300);
if (!hadDataDir) rmSync(join(folder, ".meshwick"), { recursive: true, force: true });
console.log("release smoke passed");
process.exit(0);
