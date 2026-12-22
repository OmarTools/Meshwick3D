#!/usr/bin/env node
/**
 * Start the packaged Meshwick server and open the studio in the default browser.
 *
 * Runs from an unpacked release archive: no install step, only Node.js 22+.
 * Picks the next free port when 8080 is taken, waits until the server answers,
 * then opens the browser. `MESHWICK_NO_OPEN=1` skips the browser (used by the
 * release smoke test).
 */

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { createServer } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const REQUIRED_NODE_MAJOR = 22;
const nodeMajor = Number(process.versions.node.split(".")[0]);
if (!Number.isFinite(nodeMajor) || nodeMajor < REQUIRED_NODE_MAJOR) {
  console.error(
    `Meshwick needs Node.js ${REQUIRED_NODE_MAJOR} or newer (this is ${process.versions.node}).`,
  );
  console.error("Install it from https://nodejs.org/ and run this again.");
  process.exit(1);
}

const root = dirname(fileURLToPath(import.meta.url));
const entry = join(root, ".output", "server", "index.mjs");
if (!existsSync(entry)) {
  console.error(
    "Meshwick: .output/server/index.mjs is missing. Unpack the whole archive, then run the launcher again.",
  );
  process.exit(1);
}

const host = process.env.HOST?.trim() || "127.0.0.1";

function portIsFree(port) {
  return new Promise((resolve) => {
    const probe = createServer();
    probe.once("error", () => resolve(false));
    probe.once("listening", () => probe.close(() => resolve(true)));
    probe.listen(port, host);
  });
}

async function pickPort() {
  const wanted = Number(process.env.PORT) || 8080;
  const start = Number.isInteger(wanted) && wanted > 0 && wanted < 65536 ? wanted : 8080;
  for (let port = start; port < Math.min(start + 20, 65536); port += 1) {
    if (await portIsFree(port)) return port;
  }
  throw new Error(`no free port between ${start} and ${start + 19}`);
}

let port;
try {
  port = await pickPort();
} catch (error) {
  console.error(
    `Meshwick could not find a free port: ${error instanceof Error ? error.message : error}`,
  );
  process.exit(1);
}

const url = `http://${host}:${port}/`;
const mcpUrl = `${url}api/mcp`;
const child = spawn(process.execPath, [entry], {
  cwd: root,
  env: {
    ...process.env,
    PORT: String(port),
    HOST: host,
    NODE_ENV: process.env.NODE_ENV || "production",
  },
  stdio: "inherit",
});

let stopped = false;
const stop = () => {
  if (stopped) return;
  stopped = true;
  if (child.exitCode === null && !child.killed) child.kill();
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
child.on("exit", (code, signal) => {
  process.exit(code ?? (signal ? 1 : 0));
});

let opened = false;
function openBrowser() {
  if (opened || process.env.MESHWICK_NO_OPEN) return;
  opened = true;
  const [command, args] =
    process.platform === "win32"
      ? ["cmd", ["/c", "start", "", url]]
      : process.platform === "darwin"
        ? ["open", [url]]
        : ["xdg-open", [url]];
  try {
    const opener = spawn(command, args, { stdio: "ignore", detached: true });
    opener.on("error", () => {
      /* the console still prints the URL */
    });
    opener.unref();
  } catch {
    /* the console still prints the URL */
  }
}

console.log(`Meshwick is starting at ${url}`);
console.log(`MCP endpoint for AI agents: ${mcpUrl}`);
console.log("Keep this window open while you use Meshwick. Press Ctrl+C to stop it.\n");

for (let attempt = 0; attempt < 120; attempt += 1) {
  if (child.exitCode !== null) break;
  try {
    const response = await fetch(url);
    if (response.ok) {
      openBrowser();
      break;
    }
  } catch {
    /* the server is still booting */
  }
  await new Promise((resolve) => setTimeout(resolve, 500));
}
