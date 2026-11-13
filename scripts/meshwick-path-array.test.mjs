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

function node(id) {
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
    material: material({ color: "#6a7a5a" }),
    visible: true,
    mesh: boxMesh(),
  };
}

function sceneWith(nodes) {
  return { ...defaultScene(), nodes };
}

function positionsOf(scene, skip = 1) {
  return scene.nodes.slice(skip).map((copy) => copy.position.map((value) => Number(value.toFixed(4))));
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

describe("Meshwick path array", () => {
  it("spaces copies evenly along a straight path", () => {
    const scene = sceneWith([node("post")]);
    const result = applyTool(scene, "meshwick_path_array", {
      ids: ["post"],
      points: [[0, 0, 0], [4, 0, 0]],
      count: 5,
      align: false,
    });
    assert.notEqual(result.ok, false, result.note);
    assert.deepEqual(positionsOf(result.scene), [
      [0, 0, 0],
      [1, 0, 0],
      [2, 0, 0],
      [3, 0, 0],
      [4, 0, 0],
    ]);
    assert.match(result.note, /5 copies along a 2-point path/);
  });

  it("measures spacing by arc length around a corner", () => {
    const scene = sceneWith([node("post")]);
    const result = applyTool(scene, "meshwick_path_array", {
      ids: ["post"],
      points: [[0, 0, 0], [2, 0, 0], [2, 0, 2]],
      count: 5,
      align: false,
    });
    assert.notEqual(result.ok, false, result.note);
    assert.deepEqual(positionsOf(result.scene), [
      [0, 0, 0],
      [1, 0, 0],
      [2, 0, 0],
      [2, 0, 1],
      [2, 0, 2],
    ]);
  });

  it("turns copies to face along the path", () => {
    const scene = sceneWith([node("post")]);
    const forward = applyTool(scene, "meshwick_path_array", { ids: ["post"], points: [[0, 0, 0], [4, 0, 0]], count: 2 });
    const backward = applyTool(scene, "meshwick_path_array", { ids: ["post"], points: [[4, 0, 0], [0, 0, 0]], count: 2 });
    assert.notEqual(forward.ok, false, forward.note);
    assert.notEqual(backward.ok, false, backward.note);
    for (const copy of forward.scene.nodes.slice(1)) assert.ok(Math.abs(copy.rotation[1] - 90) < 1e-6);
    for (const copy of backward.scene.nodes.slice(1)) assert.ok(Math.abs(copy.rotation[1] + 90) < 1e-6);
  });

  it("taper the array toward the end", () => {
    const scene = sceneWith([node("post")]);
    const result = applyTool(scene, "meshwick_path_array", {
      ids: ["post"],
      points: [[0, 0, 0], [3, 0, 0]],
      count: 3,
      scaleEnd: 0.5,
      align: false,
    });
    assert.notEqual(result.ok, false, result.note);
    const scales = result.scene.nodes.slice(1).map((copy) => Number(copy.scale[0].toFixed(4)));
    assert.deepEqual(scales, [1, 0.75, 0.5]);
  });

  it("rounds corners when smoothing is on", () => {
    const scene = sceneWith([node("post")]);
    const corner = [[0, 0, 0], [2, 0, 0], [2, 0, 2]];
    const sharp = applyTool(scene, "meshwick_path_array", { ids: ["post"], points: corner, count: 5, align: false });
    const smooth = applyTool(scene, "meshwick_path_array", { ids: ["post"], points: corner, count: 5, smooth: 4, align: false });
    assert.notEqual(sharp.ok, false, sharp.note);
    assert.notEqual(smooth.ok, false, smooth.note);
    const sharpPoints = positionsOf(sharp.scene);
    const smoothPoints = positionsOf(smooth.scene);
    assert.ok(sharpPoints.some((point) => point[0] === 2 && point[2] === 0), "sharp corner is sampled");
    assert.notDeepEqual(smoothPoints, sharpPoints, "smoothing moves the copies");
    assert.ok(
      smoothPoints.some((point) => point[2] < -0.02),
      `the curve bulges outside the straight run (${JSON.stringify(smoothPoints)})`,
    );
    assert.equal(smooth.scene.nodes.length, 6);
  });

  it("refuses short paths, unknown ids, and node-cap overflows", () => {
    const scene = sceneWith([node("a"), node("b")]);
    const single = applyTool(scene, "meshwick_path_array", { ids: ["a"], points: [[0, 0, 0]], count: 4 });
    assert.equal(single.ok, false);
    assert.match(single.note, /at least two path points/);
    const flat = applyTool(scene, "meshwick_path_array", { ids: ["a"], points: [[1, 1, 1], [1, 1, 1]], count: 4 });
    assert.equal(flat.ok, false);
    assert.match(flat.note, /no length/);
    const missing = applyTool(scene, "meshwick_path_array", { ids: ["nope"], points: [[0, 0, 0], [1, 0, 0]], count: 4 });
    assert.equal(missing.ok, false);
    assert.match(missing.note, /mesh ids/);
    const tooMany = applyTool(scene, "meshwick_path_array", { ids: ["a", "b"], points: [[0, 0, 0], [1, 0, 0]], count: 48 });
    assert.equal(tooMany.ok, false);
    assert.match(tooMany.note, /node cap/);
  });
});
