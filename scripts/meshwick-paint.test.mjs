import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { createServer } from "vite";

let server;
let applyTool;
let defaultScene;
let material;

const CUBE = {
  positions: [-0.5, -0.5, -0.5, 0.5, -0.5, -0.5, 0.5, 0.5, -0.5, -0.5, 0.5, -0.5, -0.5, -0.5, 0.5, 0.5, -0.5, 0.5, 0.5, 0.5, 0.5, -0.5, 0.5, 0.5],
  indices: [0, 3, 2, 0, 2, 1, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 3, 7, 6, 3, 6, 2, 0, 4, 7, 0, 7, 3, 1, 2, 6, 1, 6, 5],
};

const PLANE = {
  positions: [-1, 0, -1, 1, 0, -1, 1, 0, 1, -1, 0, 1],
  indices: [0, 2, 1, 0, 3, 2],
};

function gridMesh(n) {
  const positions = [];
  for (let z = 0; z < n; z += 1) {
    for (let x = 0; x < n; x += 1) positions.push(x, 0, z);
  }
  const indices = [];
  for (let z = 0; z < n - 1; z += 1) {
    for (let x = 0; x < n - 1; x += 1) {
      const a = z * n + x;
      indices.push(a, a + n, a + 1, a + 1, a + n, a + n + 1);
    }
  }
  return { positions, indices };
}

function node(id, mesh, position = [0, 0, 0], rotation = [0, 0, 0]) {
  return {
    id,
    name: id,
    kind: "lowpoly",
    shape: "custom",
    params: {},
    position,
    rotation,
    scale: [1, 1, 1],
    pivot: [0, 0, 0],
    material: material({ color: "#224466" }),
    visible: true,
    mesh,
  };
}

function sceneWith(nodes) {
  return { ...defaultScene(), nodes };
}

function colorAt(mesh, vertex) {
  return mesh.colors.slice(vertex * 3, vertex * 3 + 3).map((value) => Math.round(value * 1000) / 1000);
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

describe("Meshwick paint rule", () => {
  it("paints a height gradient and whitens the tint", () => {
    const scene = sceneWith([node("cube", CUBE)]);
    const result = applyTool(scene, "meshwick_paint_rule", { id: "cube", rule: "height", from: "#000000", to: "#ffffff" });
    assert.notEqual(result.ok, false, result.note);
    const painted = result.scene.nodes[0];
    assert.equal(painted.mesh.positions.length, CUBE.positions.length);
    assert.equal(painted.mesh.indices.length, CUBE.indices.length);
    assert.equal(painted.mesh.colors.length, CUBE.positions.length);
    assert.deepEqual(colorAt(painted.mesh, 0), [0, 0, 0], "the bottom is the from colour");
    assert.deepEqual(colorAt(painted.mesh, 2), [1, 1, 1], "the top is the to colour");
    assert.equal(painted.material.color, "#ffffff");
    assert.equal(result.scene.nodes.length, 1, "painting edits in place");
    assert.match(result.note, /height paint/);
  });

  it("uses world space, so a moved mesh keeps its gradient", () => {
    const scene = sceneWith([node("cube", CUBE, [0, 12, 0])]);
    const result = applyTool(scene, "meshwick_paint_rule", { id: "cube", rule: "height", from: "#000000", to: "#ffffff" });
    assert.notEqual(result.ok, false, result.note);
    const mesh = result.scene.nodes[0].mesh;
    assert.deepEqual(colorAt(mesh, 0), [0, 0, 0]);
    assert.deepEqual(colorAt(mesh, 2), [1, 1, 1]);
  });

  it("paints slope from world normals", () => {
    const upright = sceneWith([node("wall", PLANE)]);
    const flat = applyTool(upright, "meshwick_paint_rule", { id: "wall", rule: "slope", from: "#000000", to: "#ffffff" });
    assert.notEqual(flat.ok, false, flat.note);
    assert.deepEqual(colorAt(flat.scene.nodes[0].mesh, 0), [0, 0, 0], "a flat plane is not steep");

    const turned = sceneWith([node("wall", PLANE, [0, 0, 0], [90, 0, 0])]);
    const vertical = applyTool(turned, "meshwick_paint_rule", { id: "wall", rule: "slope", from: "#000000", to: "#ffffff" });
    assert.notEqual(vertical.ok, false, vertical.note);
    assert.deepEqual(colorAt(vertical.scene.nodes[0].mesh, 0), [1, 1, 1], "the same plane stood on edge is fully steep");
  });

  it("repeats noise and variation with the same seed", () => {
    const scene = sceneWith([node("terrain", gridMesh(5))]);
    const first = applyTool(scene, "meshwick_paint_rule", { id: "terrain", rule: "noise", seed: 11, scale: 1 });
    const again = applyTool(scene, "meshwick_paint_rule", { id: "terrain", rule: "noise", seed: 11, scale: 1 });
    const other = applyTool(scene, "meshwick_paint_rule", { id: "terrain", rule: "noise", seed: 12, scale: 1 });
    assert.notEqual(first.ok, false, first.note);
    assert.notEqual(other.ok, false, other.note);
    assert.deepEqual(first.scene.nodes[0].mesh.colors, again.scene.nodes[0].mesh.colors);
    assert.notDeepEqual(first.scene.nodes[0].mesh.colors, other.scene.nodes[0].mesh.colors);
    const uniqueNoise = new Set(first.scene.nodes[0].mesh.colors.map((value) => value.toFixed(3)));
    assert.ok(uniqueNoise.size > 5, "noise varies across vertices");

    const variation = applyTool(scene, "meshwick_paint_rule", { id: "terrain", rule: "variation", seed: 3 });
    assert.notEqual(variation.ok, false, variation.note);
    const tones = new Set(variation.scene.nodes[0].mesh.colors.filter((_, index) => index % 3 === 0).map((value) => value.toFixed(3)));
    assert.ok(tones.size >= 5, `variation gives each vertex a tone (${tones.size})`);
  });

  it("refuses unknown ids, bad rules, and meshes without faces", () => {
    const scene = sceneWith([node("cube", CUBE), node("empty", { positions: [], indices: [] })]);
    const missing = applyTool(scene, "meshwick_paint_rule", { id: "nope" });
    assert.equal(missing.ok, false);
    assert.match(missing.note, /mesh id/);
    const rule = applyTool(scene, "meshwick_paint_rule", { id: "cube", rule: "stripes" });
    assert.equal(rule.ok, false);
    assert.match(rule.note, /height, slope, noise, or variation/);
    const empty = applyTool(scene, "meshwick_paint_rule", { id: "empty" });
    assert.equal(empty.ok, false);
    assert.match(empty.note, /mesh id|with faces/);
  });
});
