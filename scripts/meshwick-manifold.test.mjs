import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { createServer } from "vite";

let server;
let manifoldModule;
let stats;
let ops;
let types;
let handleMcp;

function cube(size = 1, center = [0, 0, 0]) {
  const s = size / 2;
  const positions = [];
  for (const [x, y, z] of [
    [-s, -s, -s], [s, -s, -s], [s, s, -s], [-s, s, -s],
    [-s, -s, s], [s, -s, s], [s, s, s], [-s, s, s],
  ]) positions.push(x + center[0], y + center[1], z + center[2]);
  return {
    positions,
    indices: [
      0, 3, 2, 0, 2, 1,
      4, 5, 6, 4, 6, 7,
      0, 1, 5, 0, 5, 4,
      3, 7, 6, 3, 6, 2,
      0, 4, 7, 0, 7, 3,
      1, 2, 6, 1, 6, 5,
    ],
  };
}

before(async () => {
  server = await createServer({
    configFile: false,
    root: process.cwd(),
    appType: "custom",
    logLevel: "error",
    resolve: { alias: { "@": path.resolve(process.cwd(), "src") } },
    server: { middlewareMode: true },
  });
  const load = (id) => server.ssrLoadModule(id);
  const [manifold, diagnostics, opsModule, typesModule, mcp] = await Promise.all([
    load("/src/lib/meshwick/manifold.ts"),
    load("/src/lib/meshwick/diagnostics.ts"),
    load("/src/lib/meshwick/ops.ts"),
    load("/src/lib/meshwick/types.ts"),
    load("/src/lib/meshwick/mcp.ts"),
  ]);
  manifoldModule = manifold;
  stats = diagnostics.meshStats;
  ops = opsModule;
  types = typesModule;
  handleMcp = mcp.handleMcp;
});

after(async () => {
  await server?.close();
});

describe("Meshwick exact Manifold boolean", () => {
  it("unions overlapping cubes into one watertight solid", async () => {
    const built = await manifoldModule.booleanMeshesManifold(cube(1), cube(1, [0.5, 0, 0]), "union");
    assert.ok(!built.error, built.error);
    const result = stats(built.mesh);
    assert.equal(result.watertight, true);
    assert.ok(Math.abs(result.volume - 1.5) < 1e-3, `union volume is 1.5 (${result.volume})`);
    assert.ok(built.mesh.indices.length > 0);
  });

  it("subtracts and intersects with exact volumes", async () => {
    const difference = await manifoldModule.booleanMeshesManifold(cube(1), cube(1, [0.5, 0, 0]), "subtract");
    assert.ok(!difference.error, difference.error);
    const cut = stats(difference.mesh);
    assert.ok(Math.abs(cut.volume - 0.5) < 1e-3, `difference volume is 0.5 (${cut.volume})`);
    assert.equal(cut.watertight, true);

    const intersection = await manifoldModule.booleanMeshesManifold(cube(1), cube(1, [0.5, 0, 0]), "intersect");
    assert.ok(!intersection.error, intersection.error);
    const shared = stats(intersection.mesh);
    assert.ok(Math.abs(shared.volume - 0.5) < 1e-3, `intersection volume is 0.5 (${shared.volume})`);
  });

  it("rejects inputs that are not closed manifolds", async () => {
    const plane = {
      positions: [-1, 0, -1, 1, 0, -1, 1, 0, 1, -1, 0, 1],
      indices: [0, 1, 2, 0, 2, 3],
    };
    const built = await manifoldModule.booleanMeshesManifold(cube(1), plane, "union");
    assert.match(built.error ?? "", /closed|manifold|kernel/i);
  });

  it("applies an exact boolean through the scene tool", async () => {
    const node = (id, mesh) => ({
      id,
      name: id,
      kind: "lowpoly",
      shape: "custom",
      params: {},
      position: [0, 0, 0],
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
      pivot: [0, 0, 0],
      material: types.material(),
      visible: true,
      mesh,
    });
    const scene = { ...types.defaultScene(), nodes: [node("a", cube(1)), node("b", cube(1, [0.5, 0, 0]))] };
    const result = await ops.applyBooleanTool(scene, { a: "a", b: "b", op: "union", engine: "manifold" });
    assert.notEqual(result.ok, false, result.note);
    assert.match(result.note, /\(manifold\)/);
    assert.equal(result.scene.nodes.length, 1);
    const merged = stats(result.scene.nodes[0].mesh);
    assert.equal(merged.watertight, true);
    assert.ok(Math.abs(merged.volume - 1.5) < 1e-3, `scene union volume is 1.5 (${merged.volume})`);
  });

  it("runs an exact boolean through the MCP tool handler", async () => {
    const scene = {
      ...types.defaultScene(),
      nodes: [
        { id: "a", name: "a", kind: "lowpoly", shape: "custom", params: {}, position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], pivot: [0, 0, 0], material: types.material(), visible: true, mesh: cube(1) },
        { id: "b", name: "b", kind: "lowpoly", shape: "custom", params: {}, position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], pivot: [0, 0, 0], material: types.material(), visible: true, mesh: cube(1, [0.5, 0, 0]) },
      ],
    };
    const request = new Request("http://localhost/api/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 7,
        method: "tools/call",
        params: { name: "meshwick_boolean", arguments: { scene, a: "a", b: "b", op: "union", engine: "manifold" } },
      }),
    });
    const response = await handleMcp(request);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.result.isError, false, JSON.stringify(body.result));
    assert.match(body.result.content[0].text, /manifold/);
    assert.equal(body.result.structuredContent.scene.nodes.length, 1);
  });

  it("returns an empty result when the solids miss", async () => {
    const built = await manifoldModule.booleanMeshesManifold(cube(1), cube(1, [4, 0, 0]), "intersect");
    assert.match(built.error ?? "", /no geometry|overlap/i);
  });
});
