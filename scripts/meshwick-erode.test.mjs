import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { createServer } from "vite";

let server;
let applyTool;
let defaultScene;
let material;

function gridMesh(nx, nz, heightAt) {
  const positions = [];
  for (let z = 0; z < nz; z += 1) {
    for (let x = 0; x < nx; x += 1) positions.push(x, heightAt(x, z), z);
  }
  const indices = [];
  for (let z = 0; z < nz - 1; z += 1) {
    for (let x = 0; x < nx - 1; x += 1) {
      const a = z * nx + x;
      const b = a + 1;
      const c = (z + 1) * nx + x;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }
  return { positions, indices };
}

function pyramidMesh() {
  return {
    positions: [
      -1, 0, -1,
      1, 0, -1,
      1, 0, 1,
      -1, 0, 1,
      0, 1, 0,
    ],
    indices: [0, 1, 2, 0, 2, 3, 0, 4, 1, 1, 4, 2, 2, 4, 3, 3, 4, 0],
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
    material: material({ color: "#6b7a52" }),
    visible: true,
    mesh,
  };
}

function sceneWith(nodes) {
  return { ...defaultScene(), nodes };
}

function heightSum(mesh) {
  let total = 0;
  for (let i = 1; i < mesh.positions.length; i += 3) total += mesh.positions[i];
  return total;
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

describe("Meshwick erode", () => {
  it("relaxes a pyramid apex without losing material", () => {
    const mesh = pyramidMesh();
    const scene = sceneWith([node("peak", mesh)]);
    const result = applyTool(scene, "meshwick_erode", { id: "peak", mode: "thermal", smooth: 0, iterations: 3 });
    assert.notEqual(result.ok, false, result.note);
    const eroded = result.scene.nodes[0].mesh;
    assert.equal(result.scene.nodes.length, 1, "erosion edits the target in place");
    assert.equal(eroded.positions.length, mesh.positions.length);
    assert.equal(eroded.indices.length, mesh.indices.length);
    const apex = eroded.positions[4 * 3 + 1];
    assert.ok(apex < 0.96, `apex drops (${apex})`);
    assert.ok(apex > 0.85, `apex stays above the base (${apex})`);
    assert.ok(Math.abs(heightSum(eroded) - heightSum(mesh)) < 1e-4, "thermal moves material, it does not delete it");
    for (let i = 0; i < mesh.positions.length; i += 3) {
      assert.equal(eroded.positions[i], mesh.positions[i], "x is untouched");
      assert.equal(eroded.positions[i + 2], mesh.positions[i + 2], "z is untouched");
    }
    assert.match(result.note, /thermal erosion/);
  });

  it("carves deeper channels where flow accumulates", () => {
    const mesh = gridMesh(5, 3, (x) => x * 0.4);
    const scene = sceneWith([node("ramp", mesh)]);
    const result = applyTool(scene, "meshwick_erode", { id: "ramp", mode: "hydraulic", smooth: 0 });
    assert.notEqual(result.ok, false, result.note);
    const eroded = result.scene.nodes[0].mesh;
    const dropAt = (x) => {
      let total = 0;
      for (let z = 0; z < 3; z += 1) {
        const i = z * 5 + x;
        total += mesh.positions[i * 3 + 1] - eroded.positions[i * 3 + 1];
      }
      return total / 3;
    };
    assert.ok(dropAt(4) >= 0, "the uphill crest is never raised");
    assert.ok(dropAt(4) < 0.05, `the crest only has its own rain to carve with (${dropAt(4)})`);
    assert.ok(dropAt(1) > 0.005, `the lower channel is carved (${dropAt(1)})`);
    assert.ok(dropAt(1) > dropAt(3), `downstream carves more than upstream (${dropAt(1)} vs ${dropAt(3)})`);
    assert.ok(dropAt(3) > dropAt(4), `upstream carves more than the crest (${dropAt(3)} vs ${dropAt(4)})`);
  });

  it("combines both modes and smooths the result", () => {
    const mesh = gridMesh(6, 6, (x, z) => Math.sin(x * 0.8) * 0.6 + Math.cos(z * 0.7) * 0.4);
    const scene = sceneWith([node("hills", mesh)]);
    const result = applyTool(scene, "meshwick_erode", { id: "hills", mode: "both", smooth: 2, iterations: 4 });
    assert.notEqual(result.ok, false, result.note);
    const eroded = result.scene.nodes[0].mesh;
    const heights = eroded.positions.filter((_, i) => i % 3 === 1);
    assert.ok(heights.every((y) => Number.isFinite(y)));
    assert.notDeepEqual(eroded.positions, mesh.positions);
    assert.match(result.note, /both erosion/);
  });

  it("refuses flat meshes, tiny meshes, unknown ids, and bad modes", () => {
    const scene = sceneWith([
      node("flat", gridMesh(3, 3, () => 1)),
      node("tiny", { positions: [0, 0, 0, 1, 0, 0, 0, 0, 1], indices: [0, 1, 2] }),
    ]);
    const flat = applyTool(scene, "meshwick_erode", { id: "flat" });
    assert.equal(flat.ok, false);
    assert.match(flat.note, /height relief/);
    const tiny = applyTool(scene, "meshwick_erode", { id: "tiny" });
    assert.equal(tiny.ok, false);
    assert.match(tiny.note, /four vertices/);
    const missing = applyTool(scene, "meshwick_erode", { id: "nope" });
    assert.equal(missing.ok, false);
    assert.match(missing.note, /mesh id/);
    const badMode = applyTool(scene, "meshwick_erode", { id: "flat", mode: "wind" });
    assert.equal(badMode.ok, false);
    assert.match(badMode.note, /thermal, hydraulic, or both/);
  });
});
