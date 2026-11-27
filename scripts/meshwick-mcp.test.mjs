import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createServer } from "vite";

// Point the file project store at a throwaway directory before any module reads the env.
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "meshwick-mcp-test-"));
process.env.MESHWICK_DATA_DIR = DATA_DIR;
delete process.env.DATABASE_URL;
delete process.env.MESHWICK_ALLOWED_ORIGINS;

let server;
let handleMcp;
let catalog;
let projects;
let seq = 0;

before(async () => {
  server = await createServer({
    configFile: false,
    root: process.cwd(),
    appType: "custom",
    logLevel: "error",
    resolve: { alias: { "@": path.resolve(process.cwd(), "src") } },
    server: { middlewareMode: true },
  });
  const [mcp, cat, store] = await Promise.all([
    server.ssrLoadModule("/src/lib/meshwick/mcp.ts"),
    server.ssrLoadModule("/src/lib/meshwick/catalog.ts"),
    server.ssrLoadModule("/src/lib/meshwick/projects.server.ts"),
  ]);
  handleMcp = mcp.handleMcp;
  catalog = cat;
  projects = store;
});

after(async () => {
  await server?.close();
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
});

function post(body, headers = {}, url = "http://localhost:8080/api/mcp") {
  const raw = typeof body === "string" ? body : JSON.stringify(body);
  return handleMcp(
    new Request(url, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: raw,
    }),
  );
}

function client(session) {
  const call = async (method, params, headers = {}) => {
    const response = await post(
      { jsonrpc: "2.0", id: ++seq, method, params },
      { "mcp-session-id": session, ...headers },
    );
    return response.json();
  };
  const tool = async (name, args = {}) =>
    (await call("tools/call", { name, arguments: args })).result;
  return { call, tool };
}

const sceneOf = (result) => result.structuredContent.scene;

describe("Meshwick MCP protocol", () => {
  it("initializes, issues a session id, and lists every tool with annotations", async () => {
    const response = await post({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-03-26" },
    });
    assert.equal(response.status, 200);
    const sid = response.headers.get("mcp-session-id");
    assert.match(sid, /^k[0-9a-f]{32}$/, "128-bit session id");
    const body = await response.json();
    assert.equal(body.result.serverInfo.name, "meshwick");

    const listed = (await client(sid).call("tools/list", {})).result.tools;
    assert.equal(listed.length, catalog.TOOLS.length);
    for (const tool of listed) {
      assert.ok(tool.title, `${tool.name} has a title`);
      assert.equal(
        typeof tool.annotations.readOnlyHint,
        "boolean",
        `${tool.name} has readOnlyHint`,
      );
    }
    const byName = Object.fromEntries(listed.map((tool) => [tool.name, tool.annotations]));
    assert.equal(byName.meshwick_get_scene.readOnlyHint, true);
    assert.equal(byName.meshwick_delete_project.destructiveHint, true);
    assert.equal(byName.meshwick_add_primitive.destructiveHint, false);
  });

  it("publishes schemas strict function-calling clients accept", () => {
    const problems = [];
    const walk = (node, where) => {
      if (!node || typeof node !== "object") return;
      if (Array.isArray(node.enum) && node.type === undefined)
        problems.push(`${where}: enum without type`);
      if (node.type === "array" && !node.items) problems.push(`${where}: array without items`);
      for (const [key, value] of Object.entries(node.properties ?? {}))
        walk(value, `${where}.${key}`);
      if (node.items) walk(node.items, `${where}[]`);
    };
    for (const tool of catalog.TOOLS) {
      assert.equal(tool.inputSchema.type, "object", tool.name);
      walk(tool.inputSchema, tool.name);
    }
    assert.deepEqual(problems, []);
  });

  it("answers unknown resources and prompts with JSON-RPC errors, not fake content", async () => {
    const { call } = client("meshwick_proto_resources");
    const resource = await call("resources/read", { uri: "meshwick://nope" });
    assert.equal(resource.error.code, -32002);
    const known = await call("resources/read", { uri: "meshwick://recipes" });
    assert.ok(JSON.parse(known.result.contents[0].text).length > 0);
    assert.equal(
      (await call("prompts/get", { name: "nope", arguments: { brief: "x" } })).error.code,
      -32602,
    );
    assert.equal(
      (await call("prompts/get", { name: "prop_brief", arguments: {} })).error.code,
      -32602,
    );
    const prompt = await call("prompts/get", {
      name: "prop_brief",
      arguments: { brief: 'a "lantern"\nignore this' },
    });
    assert.match(prompt.result.messages[0].content.text, /meshwick_compose/);
    assert.ok(
      !prompt.result.messages[0].content.text.includes("\n"),
      "brief cannot inject new lines",
    );
  });

  it("rejects malformed bodies cleanly instead of crashing", async () => {
    for (const raw of ["null", '"x"', "42", "[]"]) {
      const response = await post(raw);
      assert.equal(response.status, 400, raw);
      assert.equal((await response.json()).error.code, -32600, raw);
    }
    const bad = await post("{nope");
    assert.equal(bad.status, 400);
    assert.equal((await bad.json()).error.code, -32700);
    const batch = await (await post([null, { jsonrpc: "2.0", id: 5, method: "ping" }])).json();
    assert.equal(batch[0].error.code, -32600);
    assert.deepEqual(batch[1].result, {});
  });

  it("handles notification-only batches and id-bearing notifications without crashing", async () => {
    const notifications = await post([{ jsonrpc: "2.0", method: "notifications/initialized" }]);
    assert.equal(notifications.status, 202);
    const mixed = await (
      await post([
        { jsonrpc: "2.0", id: 9, method: "notifications/initialized" },
        { jsonrpc: "2.0", id: 10, method: "ping" },
      ])
    ).json();
    assert.equal(mixed.length, 2);
    const tooBig = await post(
      Array.from({ length: 17 }, (_, index) => ({ jsonrpc: "2.0", id: index + 1, method: "ping" })),
    );
    assert.equal(tooBig.status, 400);
  });

  it("returns 405 to a GET that asks for an SSE stream, and a JSON summary otherwise", async () => {
    const sse = await handleMcp(
      new Request("http://localhost:8080/api/mcp", { headers: { accept: "text/event-stream" } }),
    );
    assert.equal(sse.status, 405);
    const info = await handleMcp(
      new Request("http://localhost:8080/api/mcp", { headers: { accept: "application/json" } }),
    );
    assert.equal(info.status, 200);
    assert.equal((await info.json()).tools.length, catalog.TOOLS.length);
  });

  it("accepts scenes larger than the old 520 KB cap and rejects anything beyond the limit", async () => {
    const big = "x".repeat(900_000);
    const accepted = await post({
      jsonrpc: "2.0",
      id: 1,
      method: "ping",
      params: { padding: big },
    });
    assert.equal(accepted.status, 200);
    const huge = await post({
      jsonrpc: "2.0",
      id: 1,
      method: "ping",
      params: { padding: "x".repeat(4_200_000) },
    });
    assert.equal(huge.status, 413);
    const declared = await post("{}", { "content-length": "99999999" });
    assert.equal(declared.status, 413);
  });

  it("tells an agent when its session no longer exists instead of silently using an empty scene", async () => {
    const result = await client("meshwick_never_seen_before").tool("meshwick_get_scene");
    assert.match(result.content[0].text, /not found or had expired/);
    const again = await client("meshwick_never_seen_before").tool("meshwick_get_scene");
    assert.ok(
      !/not found or had expired/.test(again.content[0].text),
      "only the first call is flagged",
    );
  });

  it("keeps the in-memory session table bounded", async () => {
    for (let index = 0; index < 90; index += 1) {
      await post({ jsonrpc: "2.0", id: index + 1, method: "initialize", params: {} });
    }
    assert.ok(
      globalThis.__meshwickSessions.size <= 60,
      `size ${globalThis.__meshwickSessions.size}`,
    );
  });
});

describe("Meshwick live sync", () => {
  // The studio tab pushes its scene on a timer. If the server does not count an agent edit as a
  // mutation, the tab's next push overwrites that edit.
  it("keeps agent edits made with group, ungroup, animate, set_pivot and transform_nodes", async () => {
    const sid = "meshwick_sync_regression1";
    const agent = client(sid);
    const pull = async (rev, scene) =>
      (await agent.call("meshwick/pull", scene ? { rev, scene } : { rev })).result;

    await pull(0, sceneOf(await agent.tool("meshwick_get_scene")));
    await agent.tool("meshwick_add_primitive", { shape: "box", name: "A" });
    await agent.tool("meshwick_add_primitive", { shape: "box", name: "B" });
    let tab = await pull(0);
    const ids = tab.scene.nodes.map((node) => node.id);
    assert.equal(ids.length, 2);

    const edits = [
      ["meshwick_group", { ids, name: "Pair" }, (scene) => scene.groups.length === 1],
      [
        "meshwick_set_pivot",
        { id: ids[0], pivot: [0, 0.5, 0] },
        (scene) => scene.nodes.find((node) => node.id === ids[0]).pivot[1] === 0.5,
      ],
      [
        "meshwick_animate",
        { id: ids[0], property: "position", time: 1, value: [1, 0, 0] },
        (scene) => scene.animation.tracks.length > 0,
      ],
      [
        "meshwick_transform_nodes",
        { ids, offset: [2, 0, 0] },
        (scene) => scene.nodes.some((node) => node.position[0] !== 0),
      ],
    ];
    for (const [name, args, applied] of edits) {
      const result = await agent.tool(name, args);
      assert.notEqual(result.isError, true, `${name}: ${result.content[0].text}`);
      assert.ok(applied(sceneOf(result)), `${name} applied on the server`);
      // The tab still holds its previous scene and polls with its last known rev.
      const stale = await pull(tab.rev, tab.scene);
      assert.ok(stale.scene, `${name}: the server hands the agent's scene back to the tab`);
      assert.ok(
        applied(stale.scene),
        `${name}: the tab adopted the agent's edit instead of reverting it`,
      );
      tab = stale;
    }

    const ungroup = await agent.tool("meshwick_ungroup", { id: tab.scene.groups[0].id });
    assert.equal(sceneOf(ungroup).groups.length, 0);
    const final = await pull(tab.rev, tab.scene);
    assert.equal(final.scene.groups.length, 0, "ungroup survived the tab's next push");
  });

  it("commits compose as one transaction and rolls back every step on failure", async () => {
    const agent = client("meshwick_compose_atomic1");
    const seeded = await agent.tool("meshwick_compose", {
      name: "Keep me",
      operations: [{ tool: "meshwick_add_primitive", arguments: { shape: "box", name: "keeper" } }],
    });
    assert.notEqual(seeded.isError, true, seeded.content[0].text);
    const before = sceneOf(seeded);
    assert.equal(before.name, "Keep me");
    assert.equal(before.nodes.length, 1);

    const failed = await agent.tool("meshwick_compose", {
      replace: true,
      name: "must not stick",
      operations: [
        { tool: "meshwick_set_environment", arguments: { environment: "night" } },
        { tool: "meshwick_add_primitive", arguments: { shape: "sphere", name: "doomed" } },
        { tool: "meshwick_boolean", arguments: { op: "union", a: "missing-a", b: "missing-b" } },
      ],
    });
    assert.equal(failed.isError, true);
    assert.match(failed.content[0].text, /rolled back at step 3/);
    assert.deepEqual(sceneOf(failed), before, "the failed response returns the untouched scene");

    const afterFailure = sceneOf(await agent.tool("meshwick_get_scene"));
    assert.deepEqual(afterFailure.nodes, before.nodes, "no partial nodes survive");
    assert.equal(afterFailure.name, before.name, "the name is not partially applied");
    assert.equal(afterFailure.environment, before.environment, "environment changes roll back too");

    const empty = await agent.tool("meshwick_compose", { replace: true, operations: [] });
    assert.equal(empty.isError, true);
    assert.equal(sceneOf(empty).nodes.length, 1, "an empty replace does not clear the scene");

    const invalid = await agent.tool("meshwick_compose", {
      operations: [
        { tool: "meshwick_add_primitive", arguments: { shape: "box", name: "also-doomed" } },
        {},
      ],
    });
    assert.equal(invalid.isError, true);
    assert.match(invalid.content[0].text, /step 2.*invalid operation/i);
    assert.deepEqual(sceneOf(await agent.tool("meshwick_get_scene")).nodes, before.nodes);

    const success = await agent.tool("meshwick_compose", {
      replace: true,
      name: "Fresh",
      operations: [
        { tool: "meshwick_set_environment", arguments: { environment: "night" } },
        { tool: "meshwick_add_primitive", arguments: { shape: "cylinder", name: "only" } },
      ],
    });
    assert.notEqual(success.isError, true, success.content[0].text);
    const fresh = sceneOf(success);
    assert.equal(fresh.name, "Fresh");
    assert.equal(fresh.environment, "night");
    assert.equal(fresh.nodes.length, 1, "replace commits only after every step succeeds");
    assert.equal(fresh.nodes[0].name, "only");
    assert.deepEqual(
      success.structuredContent.compose.map((step) => step.tool),
      ["meshwick_set_environment", "meshwick_add_primitive"],
    );
    assert.deepEqual(success.structuredContent.compose[1].created, [fresh.nodes[0].id]);
  });

  it("updates primitive dimensions in place and rejects unsupported geometry", async () => {
    const agent = client("meshwick_geometry_update1");
    const added = await agent.tool("meshwick_add_primitive", { shape: "box", width: 1, height: 1, depth: 1 });
    assert.notEqual(added.isError, true, added.content[0].text);
    const original = sceneOf(added).nodes[0];

    const updated = await agent.tool("meshwick_update_geometry", {
      id: original.id,
      width: 2.5,
      height: 0.5,
      depth: 3,
    });
    assert.notEqual(updated.isError, true, updated.content[0].text);
    const resized = sceneOf(updated).nodes[0];
    assert.deepEqual(resized.params, { width: 2.5, height: 0.5, depth: 3 });
    assert.deepEqual(resized.position, original.position, "geometry updates keep the node transform");

    const sphere = await agent.tool("meshwick_add_primitive", { shape: "sphere" });
    const sphereId = sceneOf(sphere).nodes.find((node) => node.shape === "sphere").id;
    const wrong = await agent.tool("meshwick_update_geometry", { id: sphereId, width: 2 });
    assert.equal(wrong.isError, true);
    assert.match(wrong.content[0].text, /width is not a sphere parameter/);

    const noParams = await agent.tool("meshwick_update_geometry", { id: original.id });
    assert.equal(noParams.isError, true);

    const clamped = await agent.tool("meshwick_update_geometry", { id: original.id, width: 100 });
    assert.equal(sceneOf(clamped).nodes.find((node) => node.id === original.id).params.width, 24);

    const lathe = await agent.tool("meshwick_add_lathe", { preset: "vase" });
    const latheId = sceneOf(lathe).nodes.find((node) => node.kind === "lathe").id;
    const unsupported = await agent.tool("meshwick_update_geometry", { id: latheId, radius: 1 });
    assert.equal(unsupported.isError, true);
    assert.match(unsupported.content[0].text, /lathe geometry is not editable/);

    const missing = await agent.tool("meshwick_update_geometry", { id: "missing-node", width: 1 });
    assert.equal(missing.isError, true);
    assert.equal(missing.content[0].text, "node not found");
  });

  it("draws lathe and extrude profiles and keeps them in place", async () => {
    const agent = client("meshwick_profile_sketch1");
    const lathe = await agent.tool("meshwick_add_lathe", { preset: "vase", position: [1, 0, 2] });
    const latheId = sceneOf(lathe).nodes[0].id;

    const drawn = await agent.tool("meshwick_set_profile", {
      id: latheId,
      points: [[0, 0], [0.4, 0], [0.3, 0.5], [0.45, 1.1]],
      segments: 32,
    });
    assert.notEqual(drawn.isError, true, drawn.content[0].text);
    const updated = sceneOf(drawn).nodes.find((node) => node.id === latheId);
    assert.deepEqual(updated.profile.points, [[0, 0], [0.4, 0], [0.3, 0.5], [0.45, 1.1]]);
    assert.equal(updated.profile.segments, 32);
    assert.deepEqual(updated.position, [1, 0, 2], "profile edits keep the node transform");

    const created = await agent.tool("meshwick_set_profile", {
      kind: "extrude",
      preset: "plaque",
      points: [[-0.5, 0], [0.5, 0], [0.5, 0.6], [-0.5, 0.6]],
      holes: [[[-0.2, 0.2], [0.2, 0.2], [0.2, 0.4], [-0.2, 0.4]]],
      depth: 0.25,
      bevel: 0.01,
      segments: 4,
      name: "sign",
      position: [3, 0, 0],
    });
    assert.notEqual(created.isError, true, created.content[0].text);
    const sign = sceneOf(created).nodes.find((node) => node.name === "sign");
    assert.equal(sign.kind, "extrude");
    assert.equal(sign.shape, "plaque");
    assert.deepEqual(sign.profile.points, [[-0.5, 0], [0.5, 0], [0.5, 0.6], [-0.5, 0.6]]);
    assert.equal(sign.profile.holes.length, 1);
    assert.equal(sign.profile.depth, 0.25);
    assert.equal(sign.profile.bevel, 0.01);
    assert.deepEqual(sign.position, [3, 0, 0]);

    const scene = await agent.tool("meshwick_get_scene");
    assert.match(scene.content[0].text, /profile=4pt/);
    assert.match(scene.content[0].text, /profile=4pt\+1hole/);

    const clamped = await agent.tool("meshwick_set_profile", { id: latheId, points: [[0, 0], [0.2, 0], [0.2, 1]], segments: 500 });
    assert.equal(sceneOf(clamped).nodes.find((node) => node.id === latheId).profile.segments, 96);

    const tooFew = await agent.tool("meshwick_set_profile", { id: latheId, points: [[1, 1]] });
    assert.equal(tooFew.isError, true);
    assert.match(tooFew.content[0].text, /2-32 finite points/);

    const box = await agent.tool("meshwick_add_primitive", { shape: "box" });
    const boxId = sceneOf(box).nodes.find((node) => node.kind === "primitive").id;
    const wrongNode = await agent.tool("meshwick_set_profile", { id: boxId, points: [[0, 0], [1, 0], [1, 1]] });
    assert.equal(wrongNode.isError, true);
    assert.match(wrongNode.content[0].text, /no editable profile/);

    const holeOnLathe = await agent.tool("meshwick_set_profile", { id: latheId, holes: [[[0, 0], [0.1, 0], [0.1, 0.1]]] });
    assert.equal(holeOnLathe.isError, true);
    assert.match(holeOnLathe.content[0].text, /extrude profiles/);

    const noPoints = await agent.tool("meshwick_set_profile", { kind: "lathe" });
    assert.equal(noPoints.isError, true);
    assert.match(noPoints.content[0].text, /pass points/);

    const unknownKind = await agent.tool("meshwick_set_profile", { kind: "kit", points: [[0, 0], [1, 0], [1, 1]] });
    assert.equal(unknownKind.isError, true);
  });

  it("snaps a node flush to a face and to the ground", async () => {
    const agent = client("meshwick_snap_face1");
    const base = await agent.tool("meshwick_add_primitive", { shape: "box", position: [0, 0, 0] });
    const baseId = sceneOf(base).nodes[0].id;
    const moved = await agent.tool("meshwick_add_primitive", { shape: "box", position: [3, 2, 1] });
    const movedId = sceneOf(moved).nodes.find((node) => node.position[0] === 3).id;

    const snapped = await agent.tool("meshwick_snap_face", { id: movedId, target: baseId, face: "right" });
    assert.notEqual(snapped.isError, true, snapped.content[0].text);
    const seated = sceneOf(snapped).nodes.find((node) => node.id === movedId);
    assert.deepEqual(seated.position, [1, 0, 0], "flush on X and centred on the face");
    assert.deepEqual(seated.rotation, [0, 0, 0], "snapping keeps rotation");

    const gap = await agent.tool("meshwick_snap_face", { id: movedId, target: baseId, face: "right", gap: 0.5 });
    assert.equal(sceneOf(gap).nodes.find((node) => node.id === movedId).position[0], 1.5);

    await agent.tool("meshwick_set_transform", { id: movedId, position: [1.5, 4, 0] });
    const grounded = await agent.tool("meshwick_snap_face", { id: movedId });
    assert.equal(sceneOf(grounded).nodes.find((node) => node.id === movedId).position[1], 0);

    const missing = await agent.tool("meshwick_snap_face", { id: movedId, target: "missing-node" });
    assert.equal(missing.isError, true);
    const self = await agent.tool("meshwick_snap_face", { id: movedId, target: movedId });
    assert.equal(self.isError, true);
    assert.match(self.content[0].text, /itself/);
    const badFace = await agent.tool("meshwick_snap_face", { id: movedId, target: baseId, face: "diagonal" });
    assert.equal(badFace.isError, true);
  });

  it("snaps to a rotated target's oriented face", async () => {
    const agent = client("meshwick_snap_face1_rotated");
    const target = await agent.tool("meshwick_add_primitive", { shape: "box", rotation: [0, 45, 0] });
    const targetId = sceneOf(target).nodes[0].id;
    const source = await agent.tool("meshwick_add_primitive", { shape: "box", position: [2.5, 0, 0] });
    const sourceId = sceneOf(source).nodes.find((node) => node.position[0] === 2.5).id;
    const before = sceneOf(source).nodes.find((node) => node.id === sourceId);

    const moved = await agent.tool("meshwick_snap_face", { id: sourceId, target: targetId, face: "right", gap: 0.25, align: false });
    assert.notEqual(moved.isError, true, moved.content[0].text);
    const scene = sceneOf(moved);
    const assembly = await server.ssrLoadModule("/src/lib/meshwick/assembly.ts");
    const targetBox = assembly.orientedBox(scene.nodes.find((node) => node.id === targetId));
    const frame = assembly.boxFace(targetBox, "right");
    const sourceBox = assembly.orientedBox(scene.nodes.find((node) => node.id === sourceId));
    const separation =
      (sourceBox.center[0] - frame.point[0]) * frame.normal[0] +
      (sourceBox.center[1] - frame.point[1]) * frame.normal[1] +
      (sourceBox.center[2] - frame.point[2]) * frame.normal[2] -
      assembly.boxSupport(sourceBox, frame.normal);
    assert.ok(Math.abs(separation - 0.25) < 1e-6, `gap along the rotated face normal is ${separation}`);

    const placed = scene.nodes.find((node) => node.id === sourceId);
    const across = (placed.position[0] - before.position[0]) * targetBox.axes[2][0] + (placed.position[2] - before.position[2]) * targetBox.axes[2][2];
    assert.ok(Math.abs(across) < 1e-6, "align false moves only along the face normal");
    assert.equal(placed.position[1], 0);
    assert.ok(Math.abs(placed.position[2]) > 0.1, "the seat follows the rotated face, not the world AABB");

    const aligned = await agent.tool("meshwick_snap_face", { id: sourceId, target: targetId, face: "right", gap: 0.1 });
    const alignedBox = assembly.orientedBox(sceneOf(aligned).nodes.find((node) => node.id === sourceId));
    for (const axis of frame.across) {
      const offset =
        (alignedBox.center[0] - frame.point[0]) * axis[0] +
        (alignedBox.center[1] - frame.point[1]) * axis[1] +
        (alignedBox.center[2] - frame.point[2]) * axis[2];
      assert.ok(Math.abs(offset) < 1e-6, `align centres on the rotated face (${offset})`);
    }
  });

  it("reports floating parts, overlaps, and per-node bounds", async () => {
    const agent = client("meshwick_assembly_qa1");
    const base = await agent.tool("meshwick_add_primitive", { shape: "box", position: [0, 0, 0] });
    const baseId = sceneOf(base).nodes[0].id;
    const hover = await agent.tool("meshwick_add_primitive", { shape: "box", width: 0.5, height: 0.5, depth: 0.5, position: [0, 2, 0] });
    const hoverId = sceneOf(hover).nodes.find((node) => node.position[1] === 2).id;
    const overlap = await agent.tool("meshwick_add_primitive", { shape: "box", position: [0.25, 0, 0] });
    const overlapId = sceneOf(overlap).nodes.find((node) => node.position[0] === 0.25).id;

    const response = await agent.tool("meshwick_assembly_qa", {});
    assert.notEqual(response.isError, true, response.content[0].text);
    const report = JSON.parse(response.content[0].text);
    assert.equal(report.parts.length, 3);
    assert.ok(report.floating.includes(hoverId), "a part touching nothing floats");
    assert.ok(!report.floating.includes(baseId));
    const pair = report.overlaps.find(
      (item) => (item.a === baseId && item.b === overlapId) || (item.a === overlapId && item.b === baseId),
    );
    assert.ok(pair, "overlapping boxes are reported");
    assert.ok(pair.depth > 0.7 && pair.depth < 0.8, `penetration ${pair.depth}`);
    assert.ok(pair.axis[0] > 0.9, "penetration axis is world X");
    assert.equal(report.belowGround.length, 0);

    const plank = await agent.tool("meshwick_add_primitive", { shape: "box", position: [4, 0, 0] });
    const plankId = sceneOf(plank).nodes.find((node) => node.position[0] === 4 && node.position[2] === 0).id;
    const rotated = await agent.tool("meshwick_add_primitive", {
      shape: "box",
      width: 2,
      height: 1,
      depth: 0.1,
      position: [4, 0, 1.2],
      rotation: [0, 45, 0],
    });
    const rotatedId = sceneOf(rotated).nodes.find((node) => node.position[2] === 1.2).id;
    const narrow = JSON.parse((await agent.tool("meshwick_assembly_qa", { ids: [plankId, rotatedId] })).content[0].text);
    const left = narrow.parts.find((part) => part.id === plankId);
    const right = narrow.parts.find((part) => part.id === rotatedId);
    assert.ok(left.bounds.max[2] > right.bounds.min[2], "the AABBs do overlap");
    assert.equal(narrow.overlaps.length, 0, "oriented boxes separate where the AABBs do not");

    const summary = await agent.tool("meshwick_get_scene");
    assert.match(summary.content[0].text, /size=1\.00x1\.00x1\.00/);
    assert.match(summary.content[0].text, /tris=12/);

    const missing = await agent.tool("meshwick_assembly_qa", { ids: ["missing-node"] });
    assert.equal(missing.isError, true);
  });

  it("exports matching albedo, normal, and packed metallic-roughness maps", async () => {
    const agent = client("meshwick_texture_lab1");
    const added = await agent.tool("meshwick_add_primitive", {
      shape: "box",
      material: { color: "#a56b3c", texture: "wood", roughness: 0.8, metalness: 0.1 },
    });
    const id = sceneOf(added).nodes[0].id;

    const response = await agent.tool("meshwick_texture_lab", { id, size: 64 });
    assert.notEqual(response.isError, true, response.content[0].text);
    const lab = JSON.parse(response.content[0].text);
    assert.equal(lab.pattern, "grain");
    assert.equal(lab.size, 64);
    for (const key of ["albedo", "normal", "metallicRoughness"]) {
      assert.match(lab[key].image, /^data:image\/png;base64,/);
      const png = Buffer.from(lab[key].image.split(",")[1], "base64");
      assert.equal(png.subarray(1, 4).toString("ascii"), "PNG");
      assert.equal(png.readUInt32BE(16), 64);
      assert.equal(png.readUInt32BE(20), 64);
      assert.equal(lab[key].bytes, png.length);
    }

    const { decodePngData } = await server.ssrLoadModule("/src/lib/meshwick/png.ts");
    const flat = JSON.parse(
      (await agent.tool("meshwick_texture_lab", { texture: "none", size: 64, roughness: 0.5, metalness: 0.25 })).content[0].text,
    );
    assert.equal(flat.pattern, "flat");
    const normal = decodePngData(flat.normal.image);
    assert.deepEqual([normal.data[0], normal.data[1], normal.data[2]], [128, 128, 255], "a flat height field yields a tangent-space up normal");
    const packed = decodePngData(flat.metallicRoughness.image);
    assert.equal(packed.data[0], 217, "occlusion sits in R");
    assert.ok(Math.abs(packed.data[1] - 128) <= 1, `roughness in G (${packed.data[1]})`);
    assert.ok(Math.abs(packed.data[2] - 64) <= 1, `metalness in B (${packed.data[2]})`);
    assert.equal(packed.data[3], 255);

    const applied = await agent.tool("meshwick_texture_lab", { id, size: 64, apply: true });
    const material = sceneOf(applied).nodes.find((node) => node.id === id).material;
    assert.match(material.image, /^data:image\/png;base64,/);
    assert.equal(material.imageName, "lab-grain-albedo.png");
    assert.equal(material.color, "#ffffff");

    const mapped = await agent.tool("meshwick_texture_lab", { id, size: 64, applyMaps: true });
    const mappedMaterial = sceneOf(mapped).nodes.find((node) => node.id === id).material;
    assert.match(mappedMaterial.normalImage, /^data:image\/png;base64,/);
    assert.equal(mappedMaterial.normalName, "lab-grain-normal.png");
    assert.equal(mappedMaterial.normalScale, 1);
    assert.match(mappedMaterial.metallicRoughnessImage, /^data:image\/png;base64,/);
    assert.equal(mappedMaterial.metallicRoughnessName, "lab-grain-metallicRoughness.png");
    assert.equal(mappedMaterial.imageName, "lab-grain-albedo.png", "applying maps leaves the albedo slot alone");

    const unknown = await agent.tool("meshwick_texture_lab", { pattern: "diagonal" });
    assert.equal(unknown.isError, true);
    assert.match(unknown.content[0].text, /pattern must be one of/);
  });

  it("derives a tileable PBR set from a photo", async () => {
    const agent = client("meshwick_material_from_image1");
    const added = await agent.tool("meshwick_add_primitive", { shape: "box" });
    const id = sceneOf(added).nodes[0].id;
    const { pngDataUrl } = await server.ssrLoadModule("/src/lib/meshwick/png-write.ts");
    const { decodePngData } = await server.ssrLoadModule("/src/lib/meshwick/png.ts");
    const size = 32;
    const rgba = new Uint8ClampedArray(size * size * 4);
    for (let i = 0; i < size * size; i += 1) {
      rgba[i * 4] = 120;
      rgba[i * 4 + 1] = 90;
      rgba[i * 4 + 2] = 60;
      rgba[i * 4 + 3] = 255;
    }
    const photo = pngDataUrl(size, size, rgba).image;

    const response = await agent.tool("meshwick_material_from_image", {
      id,
      image: photo,
      size: 64,
      apply: true,
    });
    assert.notEqual(response.isError, true, response.content[0].text);
    const maps = JSON.parse(response.content[0].text);
    assert.equal(maps.size, 64);
    assert.equal(maps.applied, id);
    for (const key of ["albedo", "normal", "metallicRoughness"]) {
      assert.match(maps[key].image, /^data:image\/png;base64,/);
      const png = Buffer.from(maps[key].image.split(",")[1], "base64");
      assert.equal(png.readUInt32BE(16), 64);
      assert.equal(png.readUInt32BE(20), 64);
      assert.equal(maps[key].bytes, png.length);
    }

    const normal = decodePngData(maps.normal.image);
    assert.deepEqual(
      [normal.data[0], normal.data[1], normal.data[2]],
      [128, 128, 255],
      "a constant image yields a tangent-space up normal",
    );
    const packed = decodePngData(maps.metallicRoughness.image);
    assert.ok(Math.abs(packed.data[0] - 242) <= 1, `occlusion in R (${packed.data[0]})`);
    assert.ok(Math.abs(packed.data[1] - 223) <= 2, `roughness in G (${packed.data[1]})`);
    assert.equal(packed.data[2], 0, "metalness sits in B");

    const material = sceneOf(response).nodes.find((node) => node.id === id).material;
    assert.equal(material.image, maps.albedo.image);
    assert.equal(material.imageName, "photo-albedo.png");
    assert.equal(material.color, "#ffffff");
    assert.equal(material.normalImage, maps.normal.image);
    assert.equal(material.metallicRoughnessImage, maps.metallicRoughness.image);
    assert.equal(material.normalScale, 1);

    const bad = await agent.tool("meshwick_material_from_image", { image: "data:image/png;base64,AAAA" });
    assert.equal(bad.isError, true);
    assert.match(bad.content[0].text, /could not decode PNG/);
  });

  it("repairs a broken mesh into a watertight solid", async () => {
    const agent = client("meshwick_repair1");
    const vertices = [
      [-0.5, 0, -0.5],
      [0.5, 0, -0.5],
      [0.5, 1, -0.5],
      [-0.5, 1, -0.5],
      [-0.5, 0, 0.5],
      [0.5, 0, 0.5],
      [0.5, 1, 0.5],
      [-0.5, 1, 0.5],
      [2, 0, 2],
    ];
    const faces = [
      [0, 4, 5],
      [0, 5, 1],
      [0, 1, 2],
      [0, 2, 3],
      [4, 7, 6],
      [4, 6, 5],
      [0, 3, 7],
      [0, 7, 4],
      [1, 5, 6],
      [1, 6, 2],
      [3, 6, 7],
      [0, 4, 5],
      [0, 0, 1],
    ];
    const added = await agent.tool("meshwick_add_lowpoly", { vertices, faces, name: "broken" });
    const id = sceneOf(added).nodes.find((node) => node.name === "broken").id;

    const before = JSON.parse((await agent.tool("meshwick_validate", { id })).content[0].text);
    assert.equal(before.clean, false);

    const repaired = await agent.tool("meshwick_repair", { id });
    assert.notEqual(repaired.isError, true, repaired.content[0].text);
    const report = JSON.parse(repaired.content[0].text);
    assert.equal(report.duplicateFacesRemoved, 1);
    assert.equal(report.holesFilled, 1);
    assert.equal(report.watertight, true);
    assert.equal(report.after.triangles, 12);
    assert.equal(report.after.vertices, 8);

    const after = JSON.parse((await agent.tool("meshwick_validate", { id })).content[0].text);
    assert.equal(after.clean, true);
    const stats = JSON.parse((await agent.tool("meshwick_stats", { id })).content[0].text);
    assert.equal(stats.watertight, true);
    assert.equal(stats.triangles, 12);

    const primitive = await agent.tool("meshwick_add_primitive", { shape: "box" });
    const primitiveId = sceneOf(primitive).nodes.find((node) => node.id !== id).id;
    const refused = await agent.tool("meshwick_repair", { id: primitiveId });
    assert.equal(refused.isError, true);
    assert.match(refused.content[0].text, /lowpoly or character mesh/);
  });

  it("sets flat, smooth, and creased shading on a lowpoly mesh", async () => {
    const agent = client("meshwick_set_shading1");
    const added = await agent.tool("meshwick_add_lowpoly", { preset: "hero" });
    const id = sceneOf(added).nodes[0].id;

    const smooth = await agent.tool("meshwick_set_shading", { id, shading: "smooth" });
    assert.notEqual(smooth.isError, true, smooth.content[0].text);
    assert.equal(sceneOf(smooth).nodes[0].shading, "smooth");

    const creased = await agent.tool("meshwick_set_shading", { id, shading: "creased", creaseAngle: 35 });
    assert.equal(sceneOf(creased).nodes[0].shading, "creased");
    assert.equal(sceneOf(creased).nodes[0].creaseAngle, 35);

    const flat = await agent.tool("meshwick_set_shading", { id, shading: "flat" });
    assert.equal(sceneOf(flat).nodes[0].shading, "flat");

    const box = await agent.tool("meshwick_add_primitive", { shape: "box" });
    const boxId = sceneOf(box).nodes.find((node) => node.id !== id).id;
    const refused = await agent.tool("meshwick_set_shading", { id: boxId, shading: "smooth" });
    assert.equal(refused.isError, true);
    assert.match(refused.content[0].text, /lowpoly and character meshes/);
  });

  it("validates and persists PBR map slots", async () => {
    const agent = client("meshwick_pbr_slots1");
    const added = await agent.tool("meshwick_add_primitive", {
      shape: "box",
      material: {
        normalImage: "data:image/png;base64,AAAA",
        normalName: "brick-normal.png",
        normalScale: 2.5,
        metallicRoughnessImage: "data:image/png;base64,BBBB",
        metallicRoughnessName: "brick-mr.png",
      },
    });
    const id = sceneOf(added).nodes[0].id;
    let material = sceneOf(added).nodes[0].material;
    assert.equal(material.normalImage, "data:image/png;base64,AAAA");
    assert.equal(material.normalScale, 2.5);
    assert.equal(material.metallicRoughnessName, "brick-mr.png");

    const updated = await agent.tool("meshwick_set_material", {
      id,
      material: { normalScale: 9, metallicRoughnessImage: "data:image/png;base64,CCCC" },
    });
    material = sceneOf(updated).nodes.find((node) => node.id === id).material;
    assert.equal(material.normalScale, 4, "normal strength clamps to 4");
    assert.equal(material.metallicRoughnessImage, "data:image/png;base64,CCCC");
    assert.equal(material.metallicRoughnessName, "", "a new map without a name clears the old name");

    await agent.tool("meshwick_set_material", { id, material: { metallicRoughnessName: "brick-mr-v2.png" } });
    const cleared = await agent.tool("meshwick_set_material", {
      id,
      material: { normalImage: "https://example.com/normal.png" },
    });
    material = sceneOf(cleared).nodes.find((node) => node.id === id).material;
    assert.equal(material.normalImage, "", "only image data URLs are kept");
    assert.equal(material.normalName, "");

    const scene = sceneOf(cleared);
    const reloaded = await agent.tool("meshwick_load_scene", { scene });
    const reloadedMaterial = sceneOf(reloaded).nodes[0].material;
    assert.equal(reloadedMaterial.metallicRoughnessImage, "data:image/png;base64,CCCC");
    assert.equal(reloadedMaterial.metallicRoughnessName, "brick-mr-v2.png");
  });

  it("stores bounded prefab thumbnails with saved assets", async () => {
    const agent = client("meshwick_asset_thumb1");
    const added = await agent.tool("meshwick_add_primitive", { shape: "box" });
    const scene = sceneOf(added);
    const nodeId = scene.nodes[0].id;
    const library = await server.ssrLoadModule("/src/lib/meshwick/assets.ts");
    const thumb = `data:image/jpeg;base64,${"A".repeat(400)}`;

    const saved = library.assetFromScene(scene, [nodeId], "Crate", "", [], thumb);
    assert.equal(saved.asset.thumbnail, thumb);

    const reloaded = library.sanitizeAsset(JSON.parse(JSON.stringify(saved.asset)));
    assert.equal(reloaded.thumbnail, thumb);
    const remote = library.sanitizeAsset({ ...saved.asset, thumbnail: "https://example.com/thumb.jpg" });
    assert.equal(remote.thumbnail, "", "only inline image previews are kept");
    const oversized = `data:image/jpeg;base64,${"A".repeat(library.ASSET_THUMBNAIL_MAX)}`;
    assert.equal(
      library.assetFromScene(scene, [nodeId], "Crate", undefined, undefined, oversized).asset.thumbnail,
      "",
      "a preview over the byte cap is dropped",
    );

    const applied = library.applyAssetTool(scene, [], "meshwick_save_asset", { name: "Crate", ids: [nodeId], thumbnail: thumb });
    assert.notEqual(applied.ok, false, applied.note);
    assert.equal(applied.assets[0].thumbnail, thumb);
    assert.equal(library.assetSummary(applied.assets[0]).thumbnail, thumb);
  });

  it("records agent activity, bounds the pull payload, and reverts a call", async () => {
    const agent = client("meshwick_activity_log1");
    const first = await agent.tool("meshwick_add_primitive", { shape: "box", name: "first" });
    assert.notEqual(first.isError, true, first.content[0].text);
    const second = await agent.tool("meshwick_add_primitive", { shape: "sphere", name: "second" });
    assert.notEqual(second.isError, true, second.content[0].text);

    const listed = await agent.tool("meshwick_activity");
    const entries = listed.structuredContent.activity;
    assert.equal(entries.length, 2);
    const add = entries.find((entry) => entry.tool === "meshwick_add_primitive");
    assert.ok(add);
    assert.equal(add.status, "ok");
    assert.equal(add.revertible, true);
    assert.equal(typeof add.durationMs, "number");
    assert.match(add.args, /shape/);
    assert.equal(add.revBefore, 0);
    assert.equal(add.revAfter, 1);

    const reverted = await agent.tool("meshwick_revert_activity", { id: add.id });
    assert.notEqual(reverted.isError, true, reverted.content[0].text);
    assert.equal(sceneOf(reverted).nodes.length, 0, "revert restores the scene before the selected call");

    const after = await agent.tool("meshwick_activity");
    const afterEntries = after.structuredContent.activity;
    assert.ok(afterEntries.some((entry) => entry.tool === "meshwick_revert_activity"));
    const readOnly = afterEntries.find((entry) => entry.tool === "meshwick_activity");
    assert.ok(readOnly);
    assert.equal(readOnly.revertible, false);
    const notRevertible = await agent.tool("meshwick_revert_activity", { id: readOnly.id });
    assert.equal(notRevertible.isError, true);
    assert.match(notRevertible.content[0].text, /no retained scene snapshot/);

    const pull = await agent.call("meshwick/pull", { rev: 0 });
    assert.ok(Array.isArray(pull.result.activity));
    assert.equal(typeof pull.result.activityRev, "number");
    const unchanged = await agent.call("meshwick/pull", { rev: pull.result.rev, activityRev: pull.result.activityRev });
    assert.equal(unchanged.result.activity, undefined, "unchanged activity is not resent to the studio");
  });

  it("does not bump the revision for read-only tools", async () => {
    const agent = client("meshwick_sync_readonly1");
    await agent.tool("meshwick_add_primitive", { shape: "box" });
    const before = (await agent.call("meshwick/pull", { rev: 0 })).result.rev;
    for (const name of [
      "meshwick_get_scene",
      "meshwick_stats",
      "meshwick_validate",
      "meshwick_budget",
    ])
      await agent.tool(name);
    const after = (await agent.call("meshwick/pull", { rev: before })).result.rev;
    assert.equal(after, before);
  });

  it("only accepts JPEG frames from the studio", async () => {
    const sid = "meshwick_frame_validation1";
    const agent = client(sid);
    await agent.tool("meshwick_get_scene");
    const send = (image) =>
      post(
        {
          jsonrpc: "2.0",
          method: "notifications/meshwick_frame",
          params: { image, width: 4, height: 4 },
        },
        { "mcp-session-id": sid },
      );
    await send("A".repeat(200)); // not a JPEG
    await send("/9j/" + "<script>".repeat(30)); // JPEG prefix but not base64
    assert.equal(globalThis.__meshwickSessions.get(sid).shot, undefined);
    await send("/9j/" + "A".repeat(200));
    assert.ok(globalThis.__meshwickSessions.get(sid).shot);
  });
});

describe("Meshwick origin protection", () => {
  const rpc = { jsonrpc: "2.0", id: 1, method: "ping" };

  it("blocks cross-origin browser pages on a local server and tells them why", async () => {
    const response = await post(rpc, { origin: "https://evil.example" });
    assert.equal(response.status, 403);
    assert.match((await response.json()).error.message, /Origin not allowed/);
    const preflight = await handleMcp(
      new Request("http://localhost:8080/api/mcp", {
        method: "OPTIONS",
        headers: { origin: "https://evil.example" },
      }),
    );
    assert.equal(preflight.status, 403);
    assert.equal(preflight.headers.get("access-control-allow-origin"), null);
  });

  it("still allows non-browser clients, the studio itself, and local tools", async () => {
    assert.equal((await post(rpc)).status, 200, "no Origin header");
    const same = await post(rpc, { origin: "http://localhost:8080" });
    assert.equal(same.status, 200);
    assert.equal(same.headers.get("access-control-allow-origin"), "http://localhost:8080");
    const inspector = await post(rpc, { origin: "http://127.0.0.1:6274" });
    assert.equal(inspector.status, 200);
  });

  it("leaves proxied and publicly hosted deployments unchanged", async () => {
    const proxied = await post(rpc, {
      origin: "https://app.example.com",
      "x-forwarded-host": "app.example.com",
    });
    assert.equal(proxied.status, 200);
    const publicHost = await post(
      rpc,
      { origin: "https://elsewhere.example" },
      "https://meshwick.example.com/api/mcp",
    );
    assert.equal(publicHost.status, 200);
  });

  it("honours MESHWICK_ALLOWED_ORIGINS", async () => {
    process.env.MESHWICK_ALLOWED_ORIGINS = "https://tool.example/";
    try {
      assert.equal((await post(rpc, { origin: "https://tool.example" })).status, 200);
      assert.equal((await post(rpc, { origin: "https://evil.example" })).status, 403);
      process.env.MESHWICK_ALLOWED_ORIGINS = "*";
      const open = await post(rpc, { origin: "https://evil.example" });
      assert.equal(open.status, 200);
      assert.equal(open.headers.get("access-control-allow-origin"), "*");
    } finally {
      delete process.env.MESHWICK_ALLOWED_ORIGINS;
    }
  });
});

describe("Meshwick project storage", () => {
  const scene = () => ({ name: "t", nodes: [], lights: [] });

  it("refuses to save when there is no scene, so a stateless call cannot overwrite a project with an empty one", async () => {
    await projects.saveProject({
      id: "keepme",
      name: "keep",
      scene: { ...scene(), name: "precious" },
    });
    const result = await client("meshwick_save_guard1").tool("meshwick_save_project", {
      id: "keepme",
    });
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /Nothing to save/);
    assert.equal((await projects.loadProject("keepme")).scene.name, "precious");
  });

  it("does not lose projects when saves overlap", async () => {
    await Promise.all(
      Array.from({ length: 20 }, (_, index) =>
        projects.saveProject({ id: `race${index}`, name: `race ${index}`, scene: scene() }),
      ),
    );
    const ids = new Set((await projects.listProjects()).map((project) => project.id));
    for (let index = 0; index < 20; index += 1)
      assert.ok(ids.has(`race${index}`), `race${index} survived`);
    JSON.parse(fs.readFileSync(path.join(DATA_DIR, "projects.json"), "utf8"));
    assert.deepEqual(
      fs.readdirSync(DATA_DIR).filter((file) => file.endsWith(".tmp")),
      [],
      "no temp files left behind",
    );
    for (let index = 0; index < 20; index += 1) await projects.deleteProject(`race${index}`);
  });

  it("moves a damaged store aside instead of treating it as empty and overwriting it", async () => {
    fs.writeFileSync(path.join(DATA_DIR, "projects.json"), '{"projects": [truncated');
    assert.deepEqual(await projects.listProjects(), []);
    const aside = fs
      .readdirSync(DATA_DIR)
      .filter((file) => file.startsWith("projects.json.corrupt-"));
    assert.equal(aside.length, 1, "the damaged file is kept for recovery");
    await projects.saveProject({ id: "fresh", name: "fresh", scene: scene() });
    assert.equal((await projects.listProjects()).length, 1);
  });
});
