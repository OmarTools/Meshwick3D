import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { createServer } from "vite";

let server;
let types;
let ops;

function cube(size = 1, y = 0) {
  const s = size / 2;
  const positions = [];
  for (const [x, dy, z] of [
    [-s, -s, -s], [s, -s, -s], [s, s, -s], [-s, s, -s],
    [-s, -s, s], [s, -s, s], [s, s, s], [-s, s, s],
  ]) positions.push(x, dy + y, z);
  const indices = [
    0, 3, 2, 0, 2, 1,
    4, 5, 6, 4, 6, 7,
    0, 1, 5, 0, 5, 4,
    3, 7, 6, 3, 6, 2,
    0, 4, 7, 0, 7, 3,
    1, 2, 6, 1, 6, 5,
  ];
  return { positions, indices };
}

function torus(ring = 1, tube = 0.3, segments = 24, sides = 8) {
  const positions = [];
  const indices = [];
  for (let i = 0; i < segments; i += 1) {
    const u = (i / segments) * Math.PI * 2;
    for (let j = 0; j < sides; j += 1) {
      const v = (j / sides) * Math.PI * 2;
      const radius = ring + tube * Math.cos(v);
      positions.push(radius * Math.cos(u), tube * Math.sin(v), radius * Math.sin(u));
    }
  }
  for (let i = 0; i < segments; i += 1) {
    for (let j = 0; j < sides; j += 1) {
      const a = i * sides + j;
      const b = ((i + 1) % segments) * sides + j;
      const c = ((i + 1) % segments) * sides + ((j + 1) % sides);
      const d = i * sides + ((j + 1) % sides);
      indices.push(a, b, c, a, c, d);
    }
  }
  return { positions, indices };
}

function node(id, mesh) {
  return {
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
  };
}

function sceneWith(...nodes) {
  return { ...types.defaultScene(), nodes };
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
  const [typesModule, opsModule] = await Promise.all([
    load("/src/lib/meshwick/types.ts"),
    load("/src/lib/meshwick/ops.ts"),
  ]);
  types = typesModule;
  ops = opsModule;
});

after(async () => {
  await server?.close();
});

describe("Meshwick mesh contracts", () => {
  it("reports genus and connected components in stats", () => {
    const scene = sceneWith(node("cube", cube()), node("ring", torus()), node("pair", cube()));
    const cubeStats = JSON.parse(ops.applyTool(scene, "meshwick_stats", { id: "cube" }).note);
    assert.equal(cubeStats.genus, 0);
    assert.equal(cubeStats.components, 1);
    assert.equal(cubeStats.watertight, true);
    const torusStats = JSON.parse(ops.applyTool(scene, "meshwick_stats", { id: "ring" }).note);
    assert.equal(torusStats.genus, 1, "a torus has one handle");
    assert.equal(torusStats.components, 1);
  });

  it("measures wall thickness and passes a realistic contract", () => {
    const scene = sceneWith(node("crate", cube(1, 0.5)));
    const result = ops.applyTool(scene, "meshwick_check", {
      id: "crate",
      maxTriangles: 12,
      watertight: true,
      ground: true,
      size: [1, 1, 1],
      tolerance: 0.001,
      minWall: 0.5,
    });
    assert.notEqual(result.ok, false, result.note);
    const report = JSON.parse(result.note);
    assert.equal(report.pass, true, JSON.stringify(report.checks));
    assert.ok(Math.abs(report.stats.minWall - 1) < 0.05, `cube wall is 1 m (${report.stats.minWall})`);
    assert.equal(report.stats.triangles, 12);
    assert.equal(report.stats.genus, 0);
    assert.equal(report.checks.find((check) => check.id === "ground").pass, true);
  });

  it("fails triangle, wall, size, and ground checks individually", () => {
    const scene = sceneWith(node("crate", cube(1, 0.5)));
    const budget = JSON.parse(ops.applyTool(scene, "meshwick_check", { id: "crate", maxTriangles: 6 }).note);
    assert.equal(budget.pass, false);
    assert.equal(budget.checks.find((check) => check.id === "triangles").pass, false);
    const wall = JSON.parse(ops.applyTool(scene, "meshwick_check", { id: "crate", minWall: 2 }).note);
    assert.equal(wall.checks.find((check) => check.id === "wall").pass, false);
    const size = JSON.parse(ops.applyTool(scene, "meshwick_check", { id: "crate", size: [2, 1, 1], tolerance: 0.01 }).note);
    assert.equal(size.checks.find((check) => check.id === "size").pass, false);
    const floatingScene = sceneWith(node("float", cube(1, 1)));
    const floating = JSON.parse(ops.applyTool(floatingScene, "meshwick_check", { id: "float", ground: true }).note);
    assert.equal(floating.checks.find((check) => check.id === "ground").pass, false);
    const watertight = JSON.parse(ops.applyTool(scene, "meshwick_check", { id: "crate", watertight: true }).note);
    assert.equal(watertight.checks.find((check) => check.id === "watertight").pass, true);
  });

  it("reports open meshes as failed topology and unknown genus", () => {
    const plane = {
      positions: [-1, 0, -1, 1, 0, -1, 1, 0, 1, -1, 0, 1],
      indices: [0, 1, 2, 0, 2, 3],
    };
    const scene = sceneWith(node("plane", plane));
    const stats = JSON.parse(ops.applyTool(scene, "meshwick_stats", { id: "plane" }).note);
    assert.equal(stats.watertight, false);
    assert.equal(stats.genus, null);
    const report = JSON.parse(ops.applyTool(scene, "meshwick_check", { id: "plane", watertight: true }).note);
    assert.equal(report.pass, false);
    assert.equal(report.checks.find((check) => check.id === "topology").pass, false);
    assert.equal(report.checks.find((check) => check.id === "watertight").pass, false);
  });

  it("refuses nodes without a mesh", () => {
    const scene = sceneWith({ ...node("empty", undefined), kind: "light", mesh: undefined });
    const result = ops.applyTool(scene, "meshwick_check", { id: "empty" });
    assert.equal(result.ok, false);
    assert.match(result.note, /mesh/);
  });
});
