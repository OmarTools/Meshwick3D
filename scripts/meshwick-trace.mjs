/**
 * Inspect and replay recorded MCP sessions.
 *
 *   npm run traces -- list
 *   npm run traces -- show <file>
 *   npm run traces -- replay <file> [--url http://127.0.0.1:8080/api/mcp] [--out scene.json]
 *
 * Replay is stateless: each response's `structuredContent.scene` becomes the input
 * of the next call, so a trace written against a live studio reproduces the same
 * scene chain anywhere the server runs.
 */

import path from "node:path";
import { writeFile } from "node:fs/promises";
import { createServer } from "vite";

const root = process.cwd();
const server = await createServer({
  configFile: false,
  root,
  appType: "custom",
  logLevel: "error",
  resolve: { alias: { "@": path.resolve(root, "src") } },
  server: { middlewareMode: true },
});

function usage() {
  console.log("usage: npm run traces -- list | show <file> | replay <file> [--url URL] [--out FILE]");
}

function flag(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? fallback : process.argv[index + 1];
}

/** A JSON-RPC result, or null when the response was an error the caller should show. */
function sceneOf(body) {
  const structured = body?.result?.structuredContent;
  return structured && typeof structured === "object" ? structured.scene ?? null : null;
}

function resultText(body) {
  const content = body?.result?.content;
  if (!Array.isArray(content)) return "";
  const text = content.find((item) => item?.type === "text")?.text;
  return typeof text === "string" ? text.replace(/\s*\n\s*/g, " ").slice(0, 160) : "";
}

async function replay(trace, url, out) {
  const { buildReplayCall, replaySteps, summarizeTrace } = await server.ssrLoadModule("/src/lib/meshwick/trace.ts");
  const steps = replaySteps(trace.records);
  const summary = summarizeTrace(trace.records);
  console.log(`${trace.file}: ${summary.calls} calls, ${summary.errors} error(s), ${summary.tools.length} tools`);
  console.log(`replaying against ${url}`);
  let scene = null;
  let failures = 0;
  for (const [index, step] of steps.entries()) {
    const payload = {
      jsonrpc: "2.0",
      id: index + 1,
      method: "tools/call",
      params: buildReplayCall(step, scene),
    };
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
        body: JSON.stringify(payload),
      });
      const body = await response.json();
      const failed = body?.result?.isError === true || Boolean(body?.error);
      if (failed) failures += 1;
      const next = sceneOf(body);
      if (next) scene = next;
      const nodes = scene && Array.isArray(scene.nodes) ? scene.nodes.length : 0;
      const note = failed ? (body?.error?.message ?? resultText(body)) : resultText(body);
      console.log(`${failed ? "✖" : "✔"} ${index + 1}. ${step.tool} — ${nodes} nodes${note ? ` — ${note}` : ""}`);
    } catch (error) {
      failures += 1;
      console.log(`✖ ${index + 1}. ${step.tool} — request failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (out && scene) {
    await writeFile(path.resolve(root, out), JSON.stringify(scene, null, 2) + "\n", "utf8");
    console.log(`final scene written to ${out}`);
  }
  console.log(failures ? `${failures} replay call(s) failed` : "replay finished with no failures");
  process.exitCode = failures ? 1 : 0;
}

try {
  const traces = await server.ssrLoadModule("/src/lib/meshwick/traces.server.ts");
  const command = process.argv[2] ?? "list";

  if (command === "list") {
    const files = await traces.listTraces();
    if (!files.length) {
      console.log(`No traces yet. They are written to ${traces.tracesDir()} as sessions run.`);
    } else {
      for (const file of files) {
        console.log(`${file.file}  ${(file.bytes / 1024).toFixed(1)} KB  ${file.modifiedAt}`);
      }
    }
  } else if (command === "show") {
    const file = process.argv[3];
    if (!file) {
      usage();
      process.exitCode = 1;
    } else {
      const trace = await traces.readTrace(file);
      if (!trace) {
        console.log(`No trace named ${file} in ${traces.tracesDir()}`);
        process.exitCode = 1;
      } else {
        const { summarizeTrace } = await server.ssrLoadModule("/src/lib/meshwick/trace.ts");
        const summary = summarizeTrace(trace.records);
        console.log(`${trace.file}: ${summary.calls} calls, ${summary.errors} error(s)`);
        console.log(summary.from && summary.to ? `${summary.from} → ${summary.to}` : "no timestamps");
        console.log(`tools: ${summary.tools.join(", ") || "none"}`);
        for (const [index, record] of trace.records.entries()) {
          console.log(`${index + 1}. ${record.status === "error" ? "✖" : "✔"} ${record.tool} — ${record.summary}`);
        }
        if (trace.skipped) console.log(`${trace.skipped} unreadable line(s) skipped`);
      }
    }
  } else if (command === "replay") {
    const file = process.argv[3];
    const trace = file ? await traces.readTrace(file) : null;
    if (!trace) {
      usage();
      process.exitCode = 1;
    } else {
      await replay(trace, flag("url", "http://127.0.0.1:8080/api/mcp"), flag("out", null));
    }
  } else {
    usage();
    process.exitCode = 1;
  }
} finally {
  await server.close();
}
