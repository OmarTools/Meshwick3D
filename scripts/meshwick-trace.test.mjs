import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createServer } from "vite";

let server;
let trace;
let store;

before(async () => {
  server = await createServer({
    configFile: false,
    root: process.cwd(),
    appType: "custom",
    logLevel: "error",
    resolve: { alias: { "@": path.resolve(process.cwd(), "src") } },
    server: { middlewareMode: true },
  });
  trace = await server.ssrLoadModule("/src/lib/meshwick/trace.ts");
  store = await server.ssrLoadModule("/src/lib/meshwick/traces.server.ts");
});

after(async () => {
  await server?.close();
});

const call = (overrides = {}) => ({
  session: "s1",
  tool: "meshwick_add_kit",
  status: "ok",
  durationMs: 12,
  summary: "added crate",
  args: { kit: "crate", position: [0, 0, 0] },
  ...overrides,
});

describe("trace records", () => {
  it("keeps the arguments and drops the scene the client sent", () => {
    const record = trace.traceRecord(call({ args: { kit: "crate", scene: { nodes: [] } } }));
    assert.equal(record.tool, "meshwick_add_kit");
    assert.deepEqual(record.arguments, { kit: "crate" });
    assert.equal(record.v, 1);
    assert.match(record.at, /^\d{4}-\d{2}-\d{2}T/);
  });

  it("refuses arguments too large to be a useful trace", () => {
    const huge = { image: "x".repeat(trace.MAX_TRACE_ARG_CHARS + 10) };
    assert.equal(trace.traceRecord(call({ args: huge })), null);
  });

  it("round-trips through JSON Lines and counts junk lines", () => {
    const text = trace.traceLine(trace.traceRecord(call())) + "not json\n{\"v\":1}\n" + trace.traceLine(trace.traceRecord(call({ status: "error" })));
    const parsed = trace.parseTrace(text);
    assert.equal(parsed.records.length, 2);
    assert.equal(parsed.skipped, 2);
    assert.equal(parsed.records[1].status, "error");
  });

  it("replays every call in order, failures included, without stale scenes", () => {
    const records = [
      trace.traceRecord(call({ tool: "meshwick_add_kit", args: { kit: "crate", scene: { nodes: [] } } })),
      trace.traceRecord(call({ tool: "meshwick_check", status: "error", args: { id: "n1" } })),
    ];
    const steps = trace.replaySteps(records);
    assert.deepEqual(steps.map((step) => step.tool), ["meshwick_add_kit", "meshwick_check"]);
    assert.deepEqual(steps[0].arguments, { kit: "crate" });
  });

  it("carries the scene forward into the next call", () => {
    const scene = { nodes: [{ id: "n1" }] };
    const params = trace.buildReplayCall({ tool: "meshwick_check", arguments: { id: "n1" } }, scene);
    assert.equal(params.name, "meshwick_check");
    assert.deepEqual(params.arguments, { id: "n1", scene });
    assert.deepEqual(trace.buildReplayCall({ tool: "t", arguments: {} }, null).arguments, {});
  });

  it("summarises calls, errors and tools", () => {
    const records = [
      trace.traceRecord(call({ tool: "meshwick_add_kit" })),
      trace.traceRecord(call({ tool: "meshwick_check", status: "error" })),
      trace.traceRecord(call({ tool: "meshwick_add_kit" })),
    ];
    const summary = trace.summarizeTrace(records);
    assert.equal(summary.calls, 3);
    assert.equal(summary.errors, 1);
    assert.deepEqual(summary.tools, ["meshwick_add_kit", "meshwick_check"]);
    assert.ok(summary.from <= summary.to);
  });
});

describe("trace storage", () => {
  it("writes a file named by a hash of the session, never the session id", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "meshwick-traces-"));
    process.env.MESHWICK_DATA_DIR = dir;
    try {
      const sessionId = "abcdefghijklmnopqrstuvwx12345678";
      const file = await store.recordTraceCall({
        sessionId,
        tool: "meshwick_add_kit",
        args: { kit: "crate" },
        status: "ok",
        durationMs: 5,
        summary: "added crate",
      });
      assert.ok(file, "a trace file should be written");
      assert.equal(path.basename(file).includes(sessionId), false);
      assert.match(path.basename(file), /^[0-9a-f]{12}-\d{4}-\d{2}-\d{2}\.jsonl$/);

      const listing = await store.listTraces();
      assert.equal(listing.length, 1);
      assert.equal(listing[0].file, path.basename(file));

      const read = await store.readTrace(path.basename(file));
      assert.equal(read.records.length, 1);
      assert.equal(read.records[0].tool, "meshwick_add_kit");
      assert.equal(read.records[0].session, store.traceSessionKey(sessionId));

      const text = await readFile(file, "utf8");
      assert.equal(text.includes(sessionId), false, "a trace must not contain a live session id");
      assert.equal(text.trim().split("\n").length, 1);
    } finally {
      delete process.env.MESHWICK_DATA_DIR;
    }
  });

  it("appends calls in order into one file per session and day", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "meshwick-traces-"));
    process.env.MESHWICK_DATA_DIR = dir;
    try {
      for (const tool of ["meshwick_add_kit", "meshwick_check"]) {
        await store.recordTraceCall({ sessionId: null, tool, args: {}, status: "ok", durationMs: 1, summary: tool });
      }
      const files = await readdir(store.tracesDir());
      assert.equal(files.length, 1);
      assert.match(files[0], /^stateless-\d{4}-\d{2}-\d{2}\.jsonl$/);
      const read = await store.readTrace(files[0]);
      assert.deepEqual(read.records.map((record) => record.tool), ["meshwick_add_kit", "meshwick_check"]);
    } finally {
      delete process.env.MESHWICK_DATA_DIR;
    }
  });

  it("stays quiet when tracing is switched off", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "meshwick-traces-"));
    process.env.MESHWICK_DATA_DIR = dir;
    process.env.MESHWICK_TRACES = "0";
    try {
      const file = await store.recordTraceCall({
        sessionId: "s",
        tool: "meshwick_add_kit",
        args: {},
        status: "ok",
        durationMs: 1,
        summary: "x",
      });
      assert.equal(file, null);
      assert.deepEqual(await store.listTraces(), []);
    } finally {
      delete process.env.MESHWICK_TRACES;
      delete process.env.MESHWICK_DATA_DIR;
    }
  });

  it("refuses to read outside the trace directory", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "meshwick-traces-"));
    process.env.MESHWICK_DATA_DIR = dir;
    try {
      await writeFile(path.join(dir, "projects.json"), "{\"projects\":[]}", "utf8");
      assert.equal(await store.readTrace("projects.json"), null);
      assert.equal(await store.readTrace("../projects.json"), null);
      assert.equal(await store.readTrace("nope.jsonl"), null);
    } finally {
      delete process.env.MESHWICK_DATA_DIR;
    }
  });
});
