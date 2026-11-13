import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { createServer } from "vite";

let server;
let applyTool;
let defaultScene;
let material;

const CORNERS = [
  [-1, -1, -1],
  [1, -1, -1],
  [1, 1, -1],
  [-1, 1, -1],
  [-1, -1, 1],
  [1, -1, 1],
  [1, 1, 1],
  [-1, 1, 1],
];

const FACES = [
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

function boxMesh(scale = 0.5) {
  return {
    positions: CORNERS.flatMap(([x, y, z]) => [x * scale, (y + 1) * scale, z * scale]),
    indices: FACES.flat(),
  };
}

function node(id, mesh, position = [0, 0, 0]) {
  return {
    id,
    name: id,
    kind: "lowpoly",
    shape: "custom",
    params: {},
    position,
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    pivot: [0, 0, 0],
    material: material({ color: "#8a6a4a" }),
    visible: true,
    mesh,
  };
}

function sceneWith(nodes) {
  return { ...defaultScene(), nodes };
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
  const [opsModule, typesModule] = await Promise.all([load("/src/lib/meshwick/ops.ts"), load("/src/lib/meshwick/types.ts")]);
  applyTool = opsModule.applyTool;
  defaultScene = typesModule.defaultScene;
  material = typesModule.material;
});

after(async () => {
  await server?.close();
});

describe("Meshwick scatter", () => {
  it("populates a disc with seated copies", () => {
    const scene = sceneWith([node("tree", boxMesh())]);
    const result = applyTool(scene, "meshwick_scatter", { ids: ["tree"], count: 6, radius: 2, seed: 4 });
    assert.notEqual(result.ok, false, result.note);
    const copies = result.scene.nodes.slice(1);
    assert.equal(copies.length, 6);
    assert.match(result.note, /6 copies/);
    for (const copy of copies) {
      const distance = Math.hypot(copy.position[0], copy.position[2]);
      assert.ok(distance <= 2 + 1e-6, `copy stays inside the disc (${distance})`);
      assert.equal(copy.position[1], 0);
      assert.notEqual(copy.id, "tree");
      assert.equal(copy.material.color, scene.nodes[0].material.color);
      assert.equal(copy.mesh, scene.nodes[0].mesh, "copies share the source mesh");
    }
  });

  it("repeats for the same seed and varies otherwise", () => {
    const scene = sceneWith([node("rock", boxMesh())]);
    const first = applyTool(scene, "meshwick_scatter", { ids: ["rock"], count: 5, radius: 3, seed: 2 });
    const again = applyTool(scene, "meshwick_scatter", { ids: ["rock"], count: 5, radius: 3, seed: 2 });
    const other = applyTool(scene, "meshwick_scatter", { ids: ["rock"], count: 5, radius: 3, seed: 3 });
    assert.deepEqual(
      first.scene.nodes.slice(1).map((copy) => copy.position),
      again.scene.nodes.slice(1).map((copy) => copy.position),
    );
    assert.notDeepEqual(
      first.scene.nodes.slice(1).map((copy) => copy.position),
      other.scene.nodes.slice(1).map((copy) => copy.position),
    );
  });

  it("copies every selected source", () => {
    const scene = sceneWith([node("a", boxMesh()), node("b", boxMesh())]);
    const result = applyTool(scene, "meshwick_scatter", { ids: ["a", "b"], count: 2, radius: 1 });
    assert.notEqual(result.ok, false, result.note);
    assert.equal(result.scene.nodes.length, 6);
    assert.match(result.note, /4 copies of 2 meshes/);
  });

  it("keeps transform jitter optional", () => {
    const scene = sceneWith([node("crate", boxMesh())]);
    const result = applyTool(scene, "meshwick_scatter", {
      ids: ["crate"],
      count: 3,
      radius: 1,
      scaleJitter: 0,
      spin: 0,
    });
    assert.notEqual(result.ok, false, result.note);
    for (const copy of result.scene.nodes.slice(1)) {
      assert.deepEqual(copy.scale, [1, 1, 1]);
      assert.deepEqual(copy.rotation, [0, 0, 0]);
    }
  });

  it("refuses a scatter past the node cap and unknown ids", () => {
    const scene = sceneWith([node("a", boxMesh()), node("b", boxMesh())]);
    const tooMany = applyTool(scene, "meshwick_scatter", { ids: ["a", "b"], count: 48, radius: 4 });
    assert.equal(tooMany.ok, false);
    assert.match(tooMany.note, /node cap/);
    const missing = applyTool(scene, "meshwick_scatter", { ids: ["nope"], count: 2 });
    assert.equal(missing.ok, false);
    assert.match(missing.note, /mesh ids/);
  });
});
