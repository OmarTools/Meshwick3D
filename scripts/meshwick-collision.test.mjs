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

function boxMesh(sx = 1, sy = 1, sz = 1, extra = []) {
  const positions = CORNERS.flatMap(([x, y, z]) => [x * sx * 0.5, y * sy * 0.5, z * sz * 0.5]);
  return { positions: [...positions, ...extra.flat()], indices: FACES.flat() };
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
    material: material({ color: "#888888" }),
    visible: true,
    mesh,
  };
}

function sceneWith(nodes) {
  return { ...defaultScene(), nodes };
}

function bounds(mesh) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < mesh.positions.length; i += 3) {
    for (let axis = 0; axis < 3; axis += 1) {
      min[axis] = Math.min(min[axis], mesh.positions[i + axis]);
      max[axis] = Math.max(max[axis], mesh.positions[i + axis]);
    }
  }
  return { min, max };
}

function volume(mesh) {
  let total = 0;
  for (let i = 0; i < mesh.indices.length; i += 3) {
    const a = mesh.indices[i] * 3;
    const b = mesh.indices[i + 1] * 3;
    const c = mesh.indices[i + 2] * 3;
    total += (mesh.positions[a] * (mesh.positions[b + 1] * mesh.positions[c + 2] - mesh.positions[b + 2] * mesh.positions[c + 1]) +
      mesh.positions[a + 1] * (mesh.positions[b + 2] * mesh.positions[c] - mesh.positions[b] * mesh.positions[c + 2]) +
      mesh.positions[a + 2] * (mesh.positions[b] * mesh.positions[c + 1] - mesh.positions[b + 1] * mesh.positions[c])) / 6;
  }
  return Math.abs(total);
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

describe("Meshwick collision", () => {
  it("builds a world-space box proxy around a moved mesh", () => {
    const scene = sceneWith([node("crate", boxMesh(2, 2, 2), [5, 1, 0])]);
    const result = applyTool(scene, "meshwick_collision", { id: "crate", shape: "box" });
    assert.notEqual(result.ok, false, result.note);
    assert.equal(result.scene.nodes.length, 2, "the source is kept");
    const proxy = result.scene.nodes.at(-1);
    assert.equal(proxy.mesh.positions.length / 3, 8);
    assert.equal(proxy.mesh.indices.length / 3, 12);
    const { min, max } = bounds(proxy.mesh);
    assert.ok(Math.abs(min[0] - 4) < 1e-6 && Math.abs(max[0] - 6) < 1e-6, `x ${min[0]}..${max[0]}`);
    assert.ok(Math.abs(min[1] - 0) < 1e-6 && Math.abs(max[1] - 2) < 1e-6, `y ${min[1]}..${max[1]}`);
    assert.ok(proxy.material.opacity < 0.5, "proxies are translucent");
    assert.match(result.note, /box proxy for crate/);
  });

  it("hulls a cube and ignores interior points", () => {
    const scene = sceneWith([node("cube", boxMesh(1, 1, 1, [0, 0, 0]))]);
    const result = applyTool(scene, "meshwick_collision", { id: "cube", shape: "hull" });
    assert.notEqual(result.ok, false, result.note);
    const proxy = result.scene.nodes.at(-1);
    assert.equal(proxy.mesh.positions.length / 3, 8, "the interior point is not a hull vertex");
    assert.equal(proxy.mesh.indices.length / 3, 12);
    assert.ok(Math.abs(volume(proxy.mesh) - 1) < 1e-6, `hull volume ${volume(proxy.mesh)}`);
    const { min, max } = bounds(proxy.mesh);
    assert.ok(Math.abs(min[1] + 0.5) < 1e-6 && Math.abs(max[1] - 0.5) < 1e-6);

    const check = applyTool(result.scene, "meshwick_validate", { id: proxy.id });
    assert.equal(JSON.parse(check.note).clean, true, check.note);
  });

  it("wraps the longest axis in a watertight capsule", () => {
    const scene = sceneWith([node("pillar", boxMesh(1, 2, 1))]);
    // 12 sides puts ring vertices on both x and z extremes, so the capsule
    // touches its bounding cylinder; an odd side count would inscribe it.
    const result = applyTool(scene, "meshwick_collision", { id: "pillar", shape: "capsule", sides: 12, rings: 3 });
    assert.notEqual(result.ok, false, result.note);
    const proxy = result.scene.nodes.at(-1);
    const { min, max } = bounds(proxy.mesh);
    assert.ok(Math.abs(min[0] + 0.5) < 1e-4 && Math.abs(max[0] - 0.5) < 1e-4, `x ${min[0]}..${max[0]}`);
    assert.ok(Math.abs(min[2] + 0.5) < 1e-4 && Math.abs(max[2] - 0.5) < 1e-4, `z ${min[2]}..${max[2]}`);
    assert.ok(Math.abs(min[1] + 1) < 1e-4 && Math.abs(max[1] - 1) < 1e-4, `y ${min[1]}..${max[1]}`);
    assert.ok(proxy.mesh.indices.length / 3 > 60);
    const check = applyTool(result.scene, "meshwick_validate", { id: proxy.id });
    const report = JSON.parse(check.note);
    assert.equal(report.clean, true, check.note);
  });

  it("refuses flat hulls, bad shapes, and unknown ids", () => {
    const flat = { positions: [-1, 0, -1, 1, 0, -1, 1, 0, 1, -1, 0, 1], indices: [0, 2, 1, 0, 3, 2] };
    const scene = sceneWith([node("sheet", flat), node("cube", boxMesh())]);
    const hull = applyTool(scene, "meshwick_collision", { id: "sheet", shape: "hull" });
    assert.equal(hull.ok, false);
    assert.match(hull.note, /non-flat/);
    const shape = applyTool(scene, "meshwick_collision", { id: "cube", shape: "sphere" });
    assert.equal(shape.ok, false);
    assert.match(shape.note, /box, hull, or capsule/);
    const missing = applyTool(scene, "meshwick_collision", { id: "nope", shape: "box" });
    assert.equal(missing.ok, false);
    assert.match(missing.note, /mesh id/);
  });
});
