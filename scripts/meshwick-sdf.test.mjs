import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { createServer } from "vite";

let server;
let sdf;
let diagnostics;
let ops;
let types;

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
  const [sdfModule, diagnosticsModule, opsModule, typesModule] = await Promise.all([
    load("/src/lib/meshwick/sdf.ts"),
    load("/src/lib/meshwick/diagnostics.ts"),
    load("/src/lib/meshwick/ops.ts"),
    load("/src/lib/meshwick/types.ts"),
  ]);
  sdf = sdfModule;
  diagnostics = diagnosticsModule;
  ops = opsModule;
  types = typesModule;
});

after(async () => {
  await server?.close();
});

function build(tree, options = {}) {
  const result = sdf.buildSdfMesh(tree, { resolution: 20, seat: false, ...options });
  assert.ok(!result.error, result.error);
  return result;
}

describe("Meshwick SDF modeling", () => {
  it("meshes a sphere into a watertight surface inside its radius", () => {
    const result = build({ op: "sphere", radius: 1 });
    const stats = diagnostics.meshStats(result.mesh);
    assert.ok(result.triangles > 100);
    assert.equal(stats.watertight, true);
    assert.ok(stats.volume > 3.5 && stats.volume < 4.6, `volume ${stats.volume}`);
    assert.ok(stats.bounds.min[0] >= -1.08 && stats.bounds.max[0] <= 1.08);
    assert.ok(stats.bounds.min[1] < 0 && stats.bounds.max[1] > 0);
  });

  it("combines shapes with smooth booleans and subtracts a cut", () => {
    const pair = build({
      op: "smooth_union",
      smoothness: 0.25,
      children: [
        { op: "sphere", radius: 0.8, position: [-0.5, 0, 0] },
        { op: "sphere", radius: 0.8, position: [0.5, 0, 0] },
      ],
    });
    assert.equal(diagnostics.meshStats(pair.mesh).watertight, true);
    assert.ok(diagnostics.meshStats(pair.mesh).bounds.max[0] > 1.2);

    const cut = build({
      op: "subtract",
      children: [
        { op: "sphere", radius: 1 },
        { op: "cylinder", radius: 0.35, height: 3 },
      ],
    });
    const stats = diagnostics.meshStats(cut.mesh);
    assert.ok(cut.triangles > 100);
    assert.equal(stats.watertight, true);
    assert.ok(stats.volume < diagnostics.meshStats(build({ op: "sphere", radius: 1 }).mesh).volume);
  });

  it("applies shell, mirror, repeat, and transform modifiers", () => {
    const plain = build({ op: "sphere", radius: 1 });
    const shell = build({ op: "shell", thickness: 0.08, children: [{ op: "sphere", radius: 1 }] });
    assert.ok(shell.triangles > plain.triangles);
    assert.equal(diagnostics.meshStats(shell.mesh).watertight, true);

    const mirrored = build({
      op: "mirror",
      axis: "x",
      children: [{ op: "sphere", radius: 0.4, position: [1, 0, 0] }],
    });
    const mirroredStats = diagnostics.meshStats(mirrored.mesh);
    assert.ok(mirroredStats.bounds.min[0] < -0.55 && mirroredStats.bounds.max[0] > 0.55);

    const repeated = build({
      op: "repeat",
      spacing: [1, 1, 1],
      count: 2,
      children: [{ op: "box", size: [0.4, 0.4, 0.4] }],
    });
    assert.ok(repeated.triangles > 12);

    const moved = build({ op: "sphere", radius: 0.5, position: [2, 0.5, 0] });
    const movedStats = diagnostics.meshStats(moved.mesh);
    assert.ok(Math.abs(movedStats.bounds.center[0] - 2) < 0.1);
    assert.ok(Math.abs(movedStats.bounds.size[0] - 1) < 0.15);
  });

  it("meshes twist, bend, taper, and displace without losing the surface", () => {
    for (const modifier of [
      { op: "twist", angle: 90 },
      { op: "bend", angle: 45 },
      { op: "taper", amount: 0.4 },
      { op: "displace", amount: 0.08, frequency: 5 },
      { op: "round", radius: 0.1 },
    ]) {
      const result = build({
        ...modifier,
        children: [{ op: "box", size: [1.2, 1.2, 1.2] }],
      });
      assert.ok(result.triangles > 0, modifier.op);
      assert.ok(result.mesh.positions.every(Number.isFinite), modifier.op);
    }
  });

  it("dual contouring keeps a box watertight with sharper corners", () => {
    const tree = { op: "box", size: [1, 1, 1] };
    const nets = build(tree);
    const dual = build(tree, { mesher: "dual_contouring" });
    assert.equal(nets.mesher, "surface_nets");
    assert.equal(dual.mesher, "dual_contouring");
    assert.equal(diagnostics.meshStats(dual.mesh).watertight, true);
    assert.ok(Math.abs(diagnostics.meshStats(dual.mesh).volume - 1) < 0.06);
    assert.ok(dual.mesh.positions.every(Number.isFinite));

    const cornerDistance = (result) => {
      let total = 0;
      for (const sx of [-1, 1]) {
        for (const sy of [-1, 1]) {
          for (const sz of [-1, 1]) {
            let closest = Infinity;
            for (let index = 0; index < result.mesh.positions.length; index += 3) {
              closest = Math.min(
                closest,
                Math.hypot(
                  result.mesh.positions[index] - sx * 0.5,
                  result.mesh.positions[index + 1] - sy * 0.5,
                  result.mesh.positions[index + 2] - sz * 0.5,
                ),
              );
            }
            total += closest;
          }
        }
      }
      return total;
    };
    assert.ok(cornerDistance(dual) < cornerDistance(nets), `${cornerDistance(dual)} vs ${cornerDistance(nets)}`);

    const sphere = build({ op: "sphere", radius: 1 }, { mesher: "dual_contouring" });
    const sphereStats = diagnostics.meshStats(sphere.mesh);
    assert.equal(sphereStats.watertight, true);
    assert.ok(sphereStats.volume > 3.5 && sphereStats.volume < 4.6, `volume ${sphereStats.volume}`);
  });

  it("rejects unknown nodes, empty booleans, and oversized trees", () => {
    assert.match(sdf.buildSdfMesh({ op: "dragon" }).error, /unknown SDF op/);
    assert.match(sdf.buildSdfMesh({ op: "union", children: [{ op: "sphere" }] }).error, /two children/);
    assert.match(
      sdf.buildSdfMesh({ op: "sphere", children: [{ op: "sphere" }] }).error,
      /primitive and cannot have children/,
    );
    let deep = { op: "sphere" };
    for (let index = 0; index < 8; index += 1) deep = { op: "round", children: [deep] };
    assert.match(sdf.buildSdfMesh(deep).error, /deeper than/);
  });

  it("adds an SDF mesh through the scene tool", () => {
    const added = ops.applyTool(types.defaultScene(), "meshwick_sdf", {
      tree: {
        op: "smooth_union",
        smoothness: 0.2,
        children: [
          { op: "sphere", radius: 0.5, position: [0, 0.6, 0] },
          { op: "box", size: [1, 0.4, 1], position: [0, 0.2, 0] },
        ],
      },
      resolution: 20,
      name: "SDF blob",
    });
    assert.notEqual(added.ok, false);
    const node = added.scene.nodes[0];
    assert.equal(node.name, "SDF blob");
    assert.equal(node.kind, "lowpoly");
    assert.equal(node.shape, "custom");
    assert.equal(node.shading, "smooth");
    assert.ok(node.mesh.indices.length > 0);
    assert.match(added.note, /SDF nodes/);
    assert.match(added.note, /Surface Nets/);
    assert.equal(diagnostics.meshStats(node.mesh).watertight, true);

    const sharp = ops.applyTool(types.defaultScene(), "meshwick_sdf", {
      tree: { op: "box", size: [1, 1, 1] },
      resolution: 20,
      mesher: "dual_contouring",
    });
    assert.notEqual(sharp.ok, false);
    assert.match(sharp.note, /dual contouring/);
    assert.equal(diagnostics.meshStats(sharp.scene.nodes[0].mesh).watertight, true);

    const bad = ops.applyTool(types.defaultScene(), "meshwick_sdf", {
      tree: { op: "sphere", radius: 1 },
      mesher: "marching_cubes",
    });
    assert.equal(bad.ok, false);
    assert.match(bad.note, /unknown SDF mesher/);
  });
});
