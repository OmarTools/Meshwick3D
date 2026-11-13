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
    material: material({ color: "#88aa66" }),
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

describe("Meshwick diagnostics", () => {
  it("reports exact stats for a closed cube", () => {
    const scene = sceneWith([node("cube", CUBE)]);
    const result = applyTool(scene, "meshwick_stats", { id: "cube" });
    assert.notEqual(result.ok, false, result.note);
    const stats = JSON.parse(result.note);
    assert.equal(stats.vertices, 8);
    assert.equal(stats.triangles, 12);
    assert.equal(stats.edges, 18);
    assert.equal(stats.boundaryEdges, 0);
    assert.equal(stats.nonManifoldEdges, 0);
    assert.equal(stats.watertight, true);
    assert.ok(Math.abs(stats.volume - 1) < 1e-6, `volume ${stats.volume}`);
    assert.ok(Math.abs(stats.surfaceArea - 6) < 1e-6, `area ${stats.surfaceArea}`);
    assert.deepEqual(stats.bounds.min, [-0.5, -0.5, -0.5]);
    assert.deepEqual(stats.bounds.size, [1, 1, 1]);
  });

  it("summarises the scene and keeps reads non-destructive", () => {
    const scene = sceneWith([node("cube", CUBE), node("plane", PLANE)]);
    const result = applyTool(scene, "meshwick_stats", {});
    assert.notEqual(result.ok, false, result.note);
    const summary = JSON.parse(result.note);
    assert.equal(summary.nodes, 2);
    assert.equal(summary.meshes, 2);
    assert.equal(summary.triangles, 14);
    assert.equal(summary.items.find((item) => item.id === "plane").watertight, false);
    assert.equal(result.scene, scene, "stats does not replace the scene");
  });

  it("flags open edges, degenerate faces, and junk vertices", () => {
    const broken = {
      positions: [...PLANE.positions, 9, 9, 9],
      indices: [...PLANE.indices, 0, 0, 1],
    };
    const scene = sceneWith([node("broken", broken), node("cube", CUBE)]);
    const result = applyTool(scene, "meshwick_validate", {});
    assert.notEqual(result.ok, false, result.note);
    const report = JSON.parse(result.note);
    assert.equal(report.checked, 2);
    assert.equal(report.clean, false);
    const kinds = new Set(report.issues.filter((issue) => issue.id === "broken").map((issue) => issue.kind));
    assert.ok(kinds.has("open-edges"));
    assert.ok(kinds.has("degenerate-faces"));
    assert.ok(kinds.has("unreferenced-vertices"));
    assert.equal(report.issues.some((issue) => issue.id === "cube"), false);

    const clean = applyTool(scene, "meshwick_validate", { id: "cube" });
    const cleanReport = JSON.parse(clean.note);
    assert.equal(cleanReport.clean, true);
    assert.equal(cleanReport.checked, 1);
  });

  it("detects non-manifold edges and duplicate vertices", () => {
    const fins = {
      positions: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, -1, 0, 0, 0, 0],
      indices: [0, 1, 2, 0, 1, 3, 1, 0, 4],
    };
    const scene = sceneWith([node("fins", fins)]);
    const report = JSON.parse(applyTool(scene, "meshwick_validate", { id: "fins" }).note);
    assert.ok(report.issues.some((issue) => issue.kind === "non-manifold-edges"));
    assert.ok(report.issues.some((issue) => issue.kind === "duplicate-vertices"));
  });

  it("refuses unknown and non-mesh ids", () => {
    const light = { ...node("lamp", undefined), kind: "light", mesh: undefined };
    const scene = sceneWith([node("cube", CUBE), light]);
    const missing = applyTool(scene, "meshwick_stats", { id: "nope" });
    assert.equal(missing.ok, false);
    assert.match(missing.note, /mesh id/);
    const nonMesh = applyTool(scene, "meshwick_validate", { id: "lamp" });
    assert.equal(nonMesh.ok, false);
    assert.match(nonMesh.note, /mesh id/);
  });
});
