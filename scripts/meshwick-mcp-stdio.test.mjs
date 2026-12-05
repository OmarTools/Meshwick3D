import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";

/** A stand-in Meshwick MCP endpoint: records requests, issues a session on initialize. */
function startStub() {
  const requests = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
    });
    req.on("end", () => {
      const message = JSON.parse(body);
      requests.push({ method: message.method, id: message.id, session: req.headers["mcp-session-id"] ?? null });
      if (message.method === "initialize") {
        res.writeHead(200, { "content-type": "application/json", "mcp-session-id": "session-abc" });
        res.end(JSON.stringify({ jsonrpc: "2.0", id: message.id, result: { protocolVersion: "2025-06-18" } }));
        return;
      }
      if (message.id === undefined) {
        res.writeHead(202);
        res.end();
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ jsonrpc: "2.0", id: message.id, result: { echoed: message.method } }));
    });
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve({ server, requests, url: `http://127.0.0.1:${server.address().port}/api/mcp` }));
  });
}

const INITIALIZE = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} });
const LIST = JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });

/**
 * Run the bridge over the given lines and collect protocol replies.
 *
 * `done` lets a test wait for something the server saw rather than for a reply: a
 * notification produces no reply, so killing the bridge on the first response would
 * race the message it was supposed to forward.
 */
function runBridge(url, lines, { replies: expected = lines.length, done = () => true } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["bin/meshwick-mcp.mjs", url], { cwd: process.cwd() });
    const replies = [];
    let buffer = "";
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearInterval(poll);
      child.kill();
      resolve(replies);
    };
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      clearInterval(poll);
      child.kill();
      reject(new Error(`bridge timed out after ${replies.length} replies`));
    }, 20000);
    const poll = setInterval(() => {
      if (replies.length >= expected && done()) finish();
    }, 25);
    child.stdout.on("data", (chunk) => {
      buffer += chunk;
      const parts = buffer.split("\n");
      buffer = parts.pop() ?? "";
      for (const part of parts) if (part.trim()) replies.push(JSON.parse(part));
      if (replies.length >= expected && done()) finish();
    });
    child.stderr.on("data", () => {});
    child.on("error", (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearInterval(poll);
      reject(error);
    });
    for (const line of lines) child.stdin.write(line + "\n");
  });
}

describe("stdio bridge", () => {
  let stub;

  before(async () => {
    stub = await startStub();
  });

  after(() => {
    stub?.server.close();
  });

  it("forwards messages and carries the session the server issued", async () => {
    const replies = await runBridge(stub.url, [INITIALIZE, LIST], { replies: 2 });
    assert.equal(replies[0].result.protocolVersion, "2025-06-18");
    assert.equal(replies[1].result.echoed, "tools/list");
    const [first, second] = stub.requests;
    assert.equal(first.session, null);
    assert.equal(second.session, "session-abc");
  });

  it("answers a notification with nothing, because the server answered with nothing", async () => {
    stub.requests.length = 0;
    const notification = JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" });
    const replies = await runBridge(stub.url, [INITIALIZE, notification], {
      replies: 1,
      done: () => stub.requests.some((request) => request.method === "notifications/initialized"),
    });
    assert.equal(replies.length, 1);
    assert.equal(replies[0].id, 1);
    assert.equal(stub.requests.at(-1).method, "notifications/initialized");
  });

  it("turns an unreachable endpoint into a JSON-RPC error instead of silence", async () => {
    const replies = await runBridge("http://127.0.0.1:9/api/mcp", [INITIALIZE], { replies: 1 });
    assert.equal(replies[0].id, 1);
    assert.match(replies[0].error.message, /could not reach/);
  });

  it("reports invalid JSON without forwarding it", async () => {
    const replies = await runBridge(stub.url, ["{not json"], { replies: 1 });
    assert.equal(replies[0].error.code, -32700);
  });
});
