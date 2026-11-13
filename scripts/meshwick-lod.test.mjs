import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { createServer } from "vite";

let server;
let types;
let ops;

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

function meshNode(id, mesh) {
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

describe("Meshwick auto LOD", () => {
  it("decimates one source into ordered levels and keeps its look", () => {
    const source = meshNode("ring", torus());
    source.name = "Ring";
    source.position = [1, 0, 2];
    source.rotation = [0, 30, 0];
    source.scale = [1, 2, 1];
    source.material = { ...types.material(), color: "#abcdef" };
    const scene = sceneWith(source);
    scene.groups = [{ id: "g1", name: "Ring assembly", nodeIds: ["ring"] }];
    const result = ops.applyTool(scene, "meshwick_auto_lod", { id: "ring", levels: 3 });
    assert.notEqual(result.ok, false, result.note);
    assert.equal(result.scene.lods.length, 1);
    const lod = result.scene.lods[0];
    assert.equal(lod.levels.length, 3);
    assert.equal(lod.levels[0].nodeId, "ring");
    assert.equal(lod.levels[0].distance, 0);
    assert.deepEqual(lod.levels.map((level) => level.name), ["High", "Ring Medium", "Ring Low"]);
    for (let index = 1; index < lod.levels.length; index += 1) {
      assert.ok(lod.levels[index].distance > lod.levels[index - 1].distance, "distances increase");
    }

    const copies = lod.levels.slice(1).map((level) => result.scene.nodes.find((node) => node.id === level.nodeId));
    assert.ok(copies.every(Boolean));
    const counts = [source, ...copies].map((node) => node.mesh.indices.length / 3);
    assert.equal(counts[0], 384);
    for (let index = 1; index < counts.length; index += 1) {
      assert.ok(counts[index] < counts[index - 1], `level ${index} is lighter than the previous level`);
    }
    assert.equal(result.scene.nodes.find((node) => node.id === "ring").mesh.indices.length / 3, 384);

    for (const copy of copies) {
      assert.deepEqual(copy.position, source.position);
      assert.deepEqual(copy.rotation, source.rotation);
      assert.deepEqual(copy.scale, source.scale);
      assert.deepEqual(copy.pivot, source.pivot);
      assert.equal(copy.material.color, "#abcdef");
      assert.equal(copy.visible, true);
      assert.equal(copy.kind, "lowpoly");
      assert.equal(copy.shape, "custom");
    }
    assert.deepEqual(result.scene.groups[0].nodeIds, ["ring", ...copies.map((copy) => copy.id)]);
  });

  it("honours ratios, distances, names, and a set name", () => {
    const scene = sceneWith(meshNode("ring", torus()));
    const result = ops.applyTool(scene, "meshwick_auto_lod", {
      id: "ring",
      levels: 2,
      ratios: [0.4],
      distances: [0, 6.5],
      levelNames: ["Full", "Proxy"],
      name: "Ring distant",
    });
    assert.notEqual(result.ok, false, result.note);
    const lod = result.scene.lods[0];
    assert.equal(lod.name, "Ring distant");
    assert.deepEqual(lod.levels.map((level) => level.name), ["Full", "Proxy"]);
    assert.equal(lod.levels[1].distance, 6.5);
    const proxy = result.scene.nodes.find((node) => node.id === lod.levels[1].nodeId);
    assert.equal(proxy.mesh.indices.length / 3, 154);
  });

  it("rejects rigged, unlinked, unmeshed, and already-linked sources", () => {
    const rigged = ops.applyTool(sceneWith(meshNode("ring", torus())), "meshwick_rig", { id: "ring", bones: 3 });
    assert.notEqual(rigged.ok, false);
    const riggedResult = ops.applyTool(rigged.scene, "meshwick_auto_lod", { id: "ring" });
    assert.equal(riggedResult.ok, false);
    assert.match(riggedResult.note, /unrigged/);

    const primitive = { ...meshNode("box", torus()), kind: "primitive", shape: "box", mesh: undefined };
    const unmeshed = ops.applyTool(sceneWith(primitive), "meshwick_auto_lod", { id: "box" });
    assert.equal(unmeshed.ok, false);
    assert.match(unmeshed.note, /lowpoly or custom/);

    const first = ops.applyTool(sceneWith(meshNode("ring", torus())), "meshwick_auto_lod", { id: "ring" });
    assert.notEqual(first.ok, false);
    const second = ops.applyTool(first.scene, "meshwick_auto_lod", { id: "ring" });
    assert.equal(second.ok, false);
    assert.match(second.note, /already belongs/);
  });

  it("rejects a ratio ladder that cannot lower the triangle count", () => {
    const source = meshNode("ring", torus());
    const result = ops.applyTool(sceneWith(source), "meshwick_auto_lod", {
      id: "ring",
      levels: 3,
      ratios: [0.9, 0.9],
    });
    assert.equal(result.ok, false);
    assert.match(result.note, /did not reduce/);
  });
});
