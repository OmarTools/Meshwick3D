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

// Unit cube centred on the origin.
function cubeMesh(size = 1) {
  const half = size / 2;
  return {
    positions: CORNERS.flatMap(([x, y, z]) => [x * half, y * half, z * half]),
    indices: FACES.flat(),
  };
}

function node(id, position = [0, 0, 0], rotation = [0, 0, 0], scale = [1, 1, 1]) {
  return {
    id,
    name: id,
    kind: "lowpoly",
    shape: "custom",
    params: {},
    position,
    rotation,
    scale,
    pivot: [0, 0, 0],
    material: material({ color: "#88aa66" }),
    visible: true,
    mesh: cubeMesh(),
  };
}

function sceneWith(nodes) {
  return { ...defaultScene(), nodes };
}

function volume(mesh) {
  let total = 0;
  for (let i = 0; i < mesh.indices.length; i += 3) {
    const a = mesh.indices[i] * 3;
    const b = mesh.indices[i + 1] * 3;
    const c = mesh.indices[i + 2] * 3;
    const ax = mesh.positions[a];
    const ay = mesh.positions[a + 1];
    const az = mesh.positions[a + 2];
    const bx = mesh.positions[b];
    const by = mesh.positions[b + 1];
    const bz = mesh.positions[b + 2];
    const cx = mesh.positions[c];
    const cy = mesh.positions[c + 1];
    const cz = mesh.positions[c + 2];
    total += (ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx)) / 6;
  }
  return Math.abs(total);
}

function bounds(mesh, axis) {
  let min = Infinity;
  let max = -Infinity;
  for (let i = axis; i < mesh.positions.length; i += 3) {
    min = Math.min(min, mesh.positions[i]);
    max = Math.max(max, mesh.positions[i]);
  }
  return [min, max];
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

describe("Meshwick boolean", () => {
  it("unions overlapping cubes into their combined volume", () => {
    const scene = sceneWith([node("a"), node("b", [0.5, 0, 0])]);
    const result = applyTool(scene, "meshwick_boolean", { a: "a", b: "b", op: "union" });
    assert.notEqual(result.ok, false, result.note);
    assert.equal(result.scene.nodes.length, 1, "the inputs are replaced");
    const mesh = result.scene.nodes[0].mesh;
    assert.ok(Math.abs(volume(mesh) - 1.5) < 1e-3, `union volume ${volume(mesh)}`);
    const [minX, maxX] = bounds(mesh, 0);
    assert.ok(Math.abs(minX + 0.5) < 1e-4 && Math.abs(maxX - 1) < 1e-4, `bounds ${minX}..${maxX}`);
    assert.ok(mesh.positions.every((value) => Number.isFinite(value)));
    assert.match(result.note, /union/);
  });

  it("intersects and subtracts the overlap", () => {
    const scene = sceneWith([node("a"), node("b", [0.5, 0, 0])]);
    const intersect = applyTool(scene, "meshwick_boolean", { a: "a", b: "b", op: "intersect" });
    assert.notEqual(intersect.ok, false, intersect.note);
    const overlap = intersect.scene.nodes[0].mesh;
    assert.ok(Math.abs(volume(overlap) - 0.5) < 1e-3, `intersection volume ${volume(overlap)}`);
    const [minX, maxX] = bounds(overlap, 0);
    assert.ok(Math.abs(minX) < 1e-4 && Math.abs(maxX - 0.5) < 1e-4, `overlap bounds ${minX}..${maxX}`);

    const subtract = applyTool(scene, "meshwick_boolean", { a: "a", b: "b", op: "subtract" });
    assert.notEqual(subtract.ok, false, subtract.note);
    const cut = subtract.scene.nodes[0].mesh;
    assert.ok(Math.abs(volume(cut) - 0.5) < 1e-3, `difference volume ${volume(cut)}`);
    assert.match(subtract.note, /Difference/);
  });

  it("bakes node transforms into the result", () => {
    const moved = sceneWith([node("a"), node("b", [2, 0, 0])]);
    const union = applyTool(moved, "meshwick_boolean", { a: "a", b: "b", op: "union" });
    assert.notEqual(union.ok, false, union.note);
    const [minX, maxX] = bounds(union.scene.nodes[0].mesh, 0);
    assert.ok(Math.abs(minX + 0.5) < 1e-4 && Math.abs(maxX - 2.5) < 1e-4, `moved bounds ${minX}..${maxX}`);
    assert.ok(Math.abs(volume(union.scene.nodes[0].mesh) - 2) < 1e-3, "two separate cubes");

    const turned = sceneWith([node("a"), node("b", [0.5, 0, 0], [0, 45, 0])]);
    const rotated = applyTool(turned, "meshwick_boolean", { a: "a", b: "b", op: "union" });
    assert.notEqual(rotated.ok, false, rotated.note);
    const [rotMin, rotMax] = bounds(rotated.scene.nodes[0].mesh, 0);
    assert.ok(rotMin <= -0.5 + 1e-6 && rotMax > 1.2, `rotation widens the union (${rotMin}..${rotMax})`);
  });

  it("keeps the inputs when asked and preserves the material", () => {
    const scene = sceneWith([node("a"), node("b", [0.5, 0, 0])]);
    const result = applyTool(scene, "meshwick_boolean", { a: "a", b: "b", op: "union", keepInputs: true, name: "Fused" });
    assert.notEqual(result.ok, false, result.note);
    assert.equal(result.scene.nodes.length, 3);
    const fused = result.scene.nodes.at(-1);
    assert.equal(fused.name, "Fused");
    assert.equal(fused.material.color, scene.nodes[0].material.color);
    assert.deepEqual(fused.position, [0, 0, 0]);
  });

  it("refuses bad operands and unknown ops", () => {
    const scene = sceneWith([node("a"), node("b", [0.5, 0, 0])]);
    const same = applyTool(scene, "meshwick_boolean", { a: "a", b: "a", op: "union" });
    assert.equal(same.ok, false);
    assert.match(same.note, /two different meshes/);
    const missing = applyTool(scene, "meshwick_boolean", { a: "a", b: "nope", op: "union" });
    assert.equal(missing.ok, false);
    assert.match(missing.note, /two mesh ids/);
    const op = applyTool(scene, "meshwick_boolean", { a: "a", b: "b", op: "merge" });
    assert.equal(op.ok, false);
    assert.match(op.note, /union, subtract, or intersect/);
  });
});
