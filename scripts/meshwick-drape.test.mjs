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

// Box spanning x/z in [-0.5, 0.5] and y in [0, height].
function boxMesh(height = 0.5) {
  const positions = CORNERS.flatMap(([x, y, z]) => [x * 0.5, ((y + 1) / 2) * height, z * 0.5]);
  return { positions, indices: FACES.flat() };
}

function planeMesh(y) {
  return {
    positions: [-2, y, -2, 2, y, -2, 2, y, 2, -2, y, 2],
    indices: [0, 2, 1, 0, 3, 2],
  };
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
    material: material({ color: "#7a6a5a" }),
    visible: true,
    mesh,
  };
}

function sceneWith(nodes) {
  return { ...defaultScene(), nodes };
}

function heights(cloth) {
  const result = [];
  for (let i = 1; i < cloth.positions.length; i += 3) result.push(cloth.positions[i]);
  return result;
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

describe("Meshwick drape", () => {
  it("settles a cloth sheet over a box and onto the floor", () => {
    const scene = sceneWith([node("box", boxMesh(0.5))]);
    const result = applyTool(scene, "meshwick_drape", { id: "box", size: 3, resolution: 12, steps: 220, seed: 1 });
    assert.notEqual(result.ok, false, result.note);
    const cloth = result.scene.nodes.at(-1);
    assert.equal(cloth.kind, "lowpoly");
    assert.equal(cloth.shape, "custom");
    assert.equal(cloth.mesh.positions.length / 3, 13 * 13);
    assert.equal(cloth.mesh.indices.length / 3, 12 * 12 * 4);
    assert.match(result.note, /draped over box/);

    const ys = heights(cloth.mesh);
    const low = Math.min(...ys);
    const high = Math.max(...ys);
    assert.ok(low > 0.008, `nothing sinks below the floor (${low})`);
    assert.ok(low < 0.05, `the hanging fabric pools on the floor (${low})`);
    assert.ok(high < 0.53, `nothing floats above the box (${high})`);
    assert.ok(high > 0.49, `the cloth rests on the box top (${high})`);
    const centre = ys[6 * 13 + 6];
    assert.ok(Math.abs(centre - 0.512) < 0.02, `centre sits on the lid (${centre})`);
    const hanging = ys.filter((y) => y > 0.1 && y < 0.45).length;
    assert.ok(hanging >= 8, `fabric hangs down the sides (${hanging} vertices)`);
  });

  it("lies flat on a plane", () => {
    const scene = sceneWith([node("floor", planeMesh(0.5))]);
    const result = applyTool(scene, "meshwick_drape", { id: "floor", size: 2, resolution: 8, steps: 160, seed: 2 });
    assert.notEqual(result.ok, false, result.note);
    const ys = heights(result.scene.nodes.at(-1).mesh);
    const low = Math.min(...ys);
    const high = Math.max(...ys);
    assert.ok(low > 0.505, `cloth stays above the plane (${low})`);
    assert.ok(high < 0.53, `cloth does not hover (${high})`);
  });

  it("repeats with the same seed and moves with another", () => {
    const scene = sceneWith([node("box", boxMesh())]);
    const options = { id: "box", size: 2, resolution: 8, steps: 90 };
    const first = applyTool(scene, "meshwick_drape", { ...options, seed: 3 });
    const again = applyTool(scene, "meshwick_drape", { ...options, seed: 3 });
    const other = applyTool(scene, "meshwick_drape", { ...options, seed: 4 });
    assert.notEqual(first.ok, false, first.note);
    assert.notEqual(again.ok, false, again.note);
    assert.notEqual(other.ok, false, other.note);
    assert.deepEqual(first.scene.nodes.at(-1).mesh.positions, again.scene.nodes.at(-1).mesh.positions);
    assert.notDeepEqual(first.scene.nodes.at(-1).mesh.positions, other.scene.nodes.at(-1).mesh.positions);
  });

  it("clamps a wild resolution to the triangle budget", () => {
    const scene = sceneWith([node("box", boxMesh())]);
    const result = applyTool(scene, "meshwick_drape", { id: "box", resolution: 200, steps: 20, size: 3 });
    assert.notEqual(result.ok, false, result.note);
    const cloth = result.scene.nodes.at(-1);
    assert.equal(cloth.mesh.positions.length / 3, 41 * 41);
    assert.ok(cloth.mesh.indices.length / 3 <= 8000);
  });

  it("refuses unknown targets and empty meshes", () => {
    const scene = sceneWith([node("box", boxMesh()), node("empty", { positions: [], indices: [] })]);
    const missing = applyTool(scene, "meshwick_drape", { id: "nope" });
    assert.equal(missing.ok, false);
    assert.match(missing.note, /target mesh id/);
    const empty = applyTool(scene, "meshwick_drape", { id: "empty" });
    assert.equal(empty.ok, false);
    assert.match(empty.note, /with faces/);
  });
});
