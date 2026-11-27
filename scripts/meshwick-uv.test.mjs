import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { createServer } from "vite";

let server;
let uv;
let lowpoly;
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
  const [uvModule, lowpolyModule, opsModule, typesModule] = await Promise.all([
    load("/src/lib/meshwick/uv.ts"),
    load("/src/lib/meshwick/lowpoly.ts"),
    load("/src/lib/meshwick/ops.ts"),
    load("/src/lib/meshwick/types.ts"),
  ]);
  uv = uvModule;
  lowpoly = lowpolyModule;
  ops = opsModule;
  types = typesModule;
});

after(async () => {
  await server?.close();
});

/** One cube with eight shared vertices, consistent outward winding. */
function cube() {
  return {
    positions: [
      -1, -1, -1, 1, -1, -1, 1, -1, 1, -1, -1, 1,
      -1, 1, -1, 1, 1, -1, 1, 1, 1, -1, 1, 1,
    ],
    indices: [
      0, 1, 2, 0, 2, 3,
      4, 6, 5, 4, 7, 6,
      0, 4, 5, 0, 5, 1,
      3, 2, 6, 3, 6, 7,
      0, 3, 7, 0, 7, 4,
      1, 5, 6, 1, 6, 2,
    ],
  };
}

function uvsOf(mesh, face) {
  const out = [];
  for (let corner = 0; corner < 3; corner += 1) {
    const offset = (face * 3 + corner) * 2;
    out.push([mesh.uvs[offset], mesh.uvs[offset + 1]]);
  }
  return out;
}

describe("Meshwick UV projection", () => {
  it("projects box UVs per corner and scales them by density", () => {
    const result = uv.projectUvs(cube(), { mode: "box", density: 2 });
    assert.ok(!result.error);
    assert.equal(result.uvs.length, 12 * 3 * 2);
    assert.ok(result.uvs.every(Number.isFinite));
    const bottom = uvsOf(result, 0);
    assert.ok(bottom.every(([u, v]) => Number.isFinite(u) && Number.isFinite(v)));
    const single = uv.projectUvs(cube(), { mode: "box", density: 2 });
    const doubled = uv.projectUvs(cube(), { mode: "box", density: 4 });
    assert.ok(Math.abs((doubled.uvs[0] - 0.5) / (single.uvs[0] - 0.5) - 2) < 1e-5);
  });

  it("projects planar UVs along the chosen axis", () => {
    const result = uv.projectUvs(cube(), { mode: "planar", axis: "y", density: 1 });
    const top = uvsOf(result, 2);
    // Top face vertices 4(-1,1,-1), 6(1,1,1), 5(1,1,-1) map x,z to u,v.
    assert.deepEqual(top, [[-0.5, -0.5], [1.5, 1.5], [1.5, -0.5]]);
  });

  it("wraps cylinders without stretching a face across the seam", () => {
    const result = uv.projectUvs(cube(), { mode: "cylindrical", density: 1 });
    const span = Math.PI;
    for (let face = 0; face < 12; face += 1) {
      const us = uvsOf(result, face).map(([u]) => u);
      assert.ok(Math.max(...us) - Math.min(...us) <= span + 1e-5);
    }
  });

  it("packs six normal charts into a padded 0..1 atlas", () => {
    const result = uv.projectUvs(cube(), { mode: "atlas" });
    assert.equal(result.charts, 6);
    assert.equal(result.uvs.length, 12 * 3 * 2);
    for (const value of result.uvs) assert.ok(value >= 0 && value <= 1, `${value} is in the atlas page`);
    const charts = new Set();
    for (let face = 0; face < 12; face += 1) charts.add(Math.floor(uvsOf(result, face)[0][1] * 2));
    assert.ok(charts.size >= 1);
  });

  it("uses stored corner UVs in facet geometry and survives a sanitize round trip", () => {
    const mesh = { ...cube(), uvs: new Array(72).fill(0).map((_, index) => index / 72) };
    const faceted = lowpoly.facetMesh(mesh);
    for (let corner = 0; corner < 36; corner += 1) {
      assert.ok(Math.abs(faceted.uvs[corner * 2] - mesh.uvs[corner * 2]) < 1e-6);
    }
    const clean = lowpoly.sanitizeMesh(mesh);
    assert.equal(clean.uvs.length, 72);
    const broken = lowpoly.sanitizeMesh({ ...cube(), uvs: [0, 0] });
    assert.equal(broken.uvs, undefined);
  });

  it("projects UVs through the scene tool and rejects primitives", () => {
    const added = ops.applyTool(types.defaultScene(), "meshwick_add_lowpoly", { preset: "hero" });
    const node = added.scene.nodes[0];
    const atlas = ops.applyTool(added.scene, "meshwick_uv_project", { id: node.id, mode: "atlas" });
    assert.notEqual(atlas.ok, false);
    const next = atlas.scene.nodes.find((item) => item.id === node.id);
    assert.equal(next.shape, "custom");
    assert.equal(next.mesh.uvs.length, next.mesh.indices.length * 2);
    assert.match(atlas.note, /atlas UVs/);

    const box = ops.applyTool(added.scene, "meshwick_add_primitive", { shape: "box" });
    const boxNode = box.scene.nodes.find((item) => item.id !== node.id);
    const refused = ops.applyTool(box.scene, "meshwick_uv_project", { id: boxNode.id, mode: "box" });
    assert.equal(refused.ok, false);
    assert.match(refused.note, /lowpoly or character mesh/);
  });
});
