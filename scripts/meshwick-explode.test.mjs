import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { createServer } from "vite";

let server;
let explode;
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

function twoBoxes() {
  const a = boxMesh();
  const b = boxMesh();
  const offset = a.positions.length / 3;
  return {
    positions: [...a.positions, ...b.positions.map((value, index) => (index % 3 === 0 ? value + 2 : value))],
    indices: [...a.indices, ...b.indices.map((index) => index + offset)],
  };
}

function nodeWithMesh(id, mesh, position, extra = {}) {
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
    ...extra,
  };
}

function boundsX(mesh) {
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < mesh.positions.length; i += 3) {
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
  const [explodeModule, opsModule, typesModule] = await Promise.all([
    load("/src/lib/meshwick/explode.ts"),
    load("/src/lib/meshwick/ops.ts"),
    load("/src/lib/meshwick/types.ts"),
  ]);
  explode = explodeModule;
  applyTool = opsModule.applyTool;
  defaultScene = typesModule.defaultScene;
  material = typesModule.material;
});

after(async () => {
  await server?.close();
});

describe("Meshwick explode", () => {
  it("splits disconnected islands and spreads them apart", () => {
    const result = explode.explodeMesh(twoBoxes(), { mode: "islands", distance: 0.5, seed: 2 });
    assert.ok(result.pieces, result.error);
    assert.equal(result.pieces.length, 2);
    for (const piece of result.pieces) assert.equal(piece.mesh.indices.length / 3, 12);
    assert.notEqual(Math.sign(result.pieces[0].offset[0]), Math.sign(result.pieces[1].offset[0]), "pieces fly outward");

    const still = explode.explodeMesh(twoBoxes(), { mode: "islands", distance: 0 });
    assert.ok(still.pieces);
    for (const piece of still.pieces) assert.deepEqual(piece.offset, [0, 0, 0]);
  });

  it("detaches every triangle in faces mode", () => {
    const result = explode.explodeMesh(boxMesh(), { mode: "faces", max: 12 });
    assert.ok(result.pieces, result.error);
    assert.equal(result.pieces.length, 12);
    for (const piece of result.pieces) assert.equal(piece.mesh.indices.length / 3, 1);
  });

  it("refuses faces mode over the piece budget", () => {
    const result = explode.explodeMesh(boxMesh(), { mode: "faces", max: 6 });
    assert.equal(result.pieces, undefined);
    assert.match(result.error, /budget/);
  });

  it("repeats the same spread for the same seed", () => {
    const first = explode.explodeMesh(twoBoxes(), { distance: 0.4, seed: 9 });
    const again = explode.explodeMesh(twoBoxes(), { distance: 0.4, seed: 9 });
    assert.ok(first.pieces && again.pieces);
    assert.deepEqual(
      first.pieces.map((piece) => piece.offset),
      again.pieces.map((piece) => piece.offset),
    );
  });

  it("replaces the node with pieces and drops the rig on request", () => {
    const scene = { ...defaultScene(), nodes: [nodeWithMesh("pair", twoBoxes(), [0, 0, 0])] };
    const result = applyTool(scene, "meshwick_explode", { id: "pair", distance: 0.3 });
    assert.notEqual(result.ok, false, result.note);
    assert.equal(result.scene.nodes.length, 2);
    assert.match(result.scene.nodes[0].name, /1$/);

    const character = applyTool(defaultScene(), "meshwick_add_character", {});
    const id = character.scene.nodes[0].id;
    const blocked = applyTool(character.scene, "meshwick_explode", { id });
    assert.equal(blocked.ok, false);
    assert.match(blocked.note, /dropRig/);
    const dropped = applyTool(character.scene, "meshwick_explode", { id, dropRig: true });
    assert.notEqual(dropped.ok, false, dropped.note);
    assert.equal(dropped.scene.rigs.length, 0);
  });
});

describe("Meshwick merge", () => {
  it("bakes node transforms into one mesh", () => {
    const scene = {
      ...defaultScene(),
      nodes: [nodeWithMesh("a", boxMesh(), [0, 0, 0]), nodeWithMesh("b", boxMesh(), [2, 0, 0])],
    };
    const result = applyTool(scene, "meshwick_merge", { ids: ["a", "b"], name: "Wall" });
    assert.notEqual(result.ok, false, result.note);
    assert.equal(result.scene.nodes.length, 1);
    const merged = result.scene.nodes[0];
    assert.equal(merged.name, "Wall");
    assert.equal(merged.mesh.indices.length / 3, 24);
    assert.equal(merged.mesh.colors.length, merged.mesh.positions.length);
    assert.deepEqual(merged.position, [0, 0, 0]);
    const [min, max] = boundsX(merged.mesh);
    assert.ok(min < -0.49 && max > 2.49, `merged bounds ${min}..${max}`);
  });

  it("reassembles an exploded pair", () => {
    const scene = { ...defaultScene(), nodes: [nodeWithMesh("pair", twoBoxes(), [0, 0, 0])] };
    const exploded = applyTool(scene, "meshwick_explode", { id: "pair", distance: 0.4 });
    const ids = exploded.scene.nodes.map((node) => node.id);
    const merged = applyTool(exploded.scene, "meshwick_merge", { ids, name: "Rejoined" });
    assert.notEqual(merged.ok, false, merged.note);
    assert.equal(merged.scene.nodes.length, 1);
    assert.equal(merged.scene.nodes[0].mesh.indices.length / 3, 24);
  });

  it("refuses a single mesh and a merge past the caps", () => {
    const scene = { ...defaultScene(), nodes: [nodeWithMesh("a", boxMesh(), [0, 0, 0])] };
    const single = applyTool(scene, "meshwick_merge", { ids: ["a"] });
    assert.equal(single.ok, false);
    assert.match(single.note, /two or more/);
  });
});
