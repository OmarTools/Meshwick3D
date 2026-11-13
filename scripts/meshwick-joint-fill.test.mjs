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

function rig(keys = []) {
  return {
    id: "rig1",
    name: "Body rig",
    nodeId: "body",
    bones: [
      { id: "b0", name: "Root", offset: [0, 0, 0], length: 0.5, rotation: [0, 0, 0] },
      { id: "b1", name: "Spine", parentId: "b0", offset: [0, 0.5, 0], length: 0.5, rotation: [0, 0, 0] },
      { id: "b2", name: "Hand.R", parentId: "b1", offset: [0, 0.5, 0], length: 0.5, rotation: [0, 0, 0] },
    ],
    keys,
  };
}

function node(id = "body", mesh = CUBE) {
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
    material: material({ color: "#999999" }),
    visible: true,
    mesh,
  };
}

function sceneWith(nodes, rigs = [rig()]) {
  return { ...defaultScene(), nodes, rigs };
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

describe("Meshwick joint fill", () => {
  it("appends a bone-pinned sphere at every joint", () => {
    const scene = sceneWith([node()]);
    const result = applyTool(scene, "meshwick_joint_fill", { id: "body" });
    assert.notEqual(result.ok, false, result.note);
    const filled = result.scene.nodes[0];
    assert.equal(result.scene.nodes.length, 1, "caps are appended, not added as nodes");
    assert.equal(filled.mesh.positions.length / 3, 8 + 3 * 26);
    assert.equal(filled.mesh.indices.length / 3, 12 + 3 * 48);
    assert.equal(result.scene.rigs[0].weightOverrides.length, 78);
    assert.deepEqual(
      [...new Set(result.scene.rigs[0].weightOverrides.map((override) => override.boneIds[0]))].sort(),
      ["b0", "b1", "b2"],
    );
    for (const override of result.scene.rigs[0].weightOverrides) {
      assert.deepEqual(override.weights, [1]);
      assert.equal(override.boneIds.length, 1);
    }
    const top = filled.mesh.positions.slice(8 * 3, 8 * 3 + 3);
    assert.ok(Math.abs(top[1] - 0.2) < 1e-6, `root cap reaches its radius (${top[1]})`);
    assert.match(result.note, /3 joint caps/);
  });

  it("caps one named bone and scales the radius", () => {
    const scene = sceneWith([node()]);
    const single = applyTool(scene, "meshwick_joint_fill", { id: "body", bone: "Spine" });
    assert.notEqual(single.ok, false, single.note);
    assert.equal(single.scene.nodes[0].mesh.positions.length / 3, 8 + 26);
    assert.equal(single.scene.rigs[0].weightOverrides.length, 26);
    assert.ok(single.scene.rigs[0].weightOverrides.every((override) => override.boneIds[0] === "b1"));

    const bigger = applyTool(scene, "meshwick_joint_fill", { id: "body", bone: "Spine", scale: 2 });
    assert.notEqual(bigger.ok, false, bigger.note);
    const capTop = bigger.scene.nodes[0].mesh.positions[8 * 3 + 1];
    // Spine head is at y=0.5 and a doubled cap is 0.4 m, so its top is 0.9.
    assert.ok(Math.abs(capTop - 0.9) < 1e-6, `the cap doubles around the spine head (${capTop})`);
    assert.match(bigger.note, /1 joint cap/);
  });

  it("keeps vertex colours aligned and preserves the rig", () => {
    const coloured = { ...CUBE, colors: CUBE.positions.map(() => 0.5) };
    const scene = sceneWith([node("body", coloured)]);
    const result = applyTool(scene, "meshwick_joint_fill", { id: "body", sides: 6, rings: 3 });
    assert.notEqual(result.ok, false, result.note);
    const mesh = result.scene.nodes[0].mesh;
    assert.equal(mesh.colors.length, mesh.positions.length);
    assert.equal(result.scene.rigs[0].bones.length, 3, "the skeleton is untouched");
    assert.equal(result.scene.rigs[0].keys.length, 0);
  });

  it("refuses unrigged nodes, unknown bones, and unknown ids", () => {
    const scene = sceneWith([node(), { ...node("loose"), id: "loose", name: "loose" }], [rig()]);
    const unrigged = applyTool(scene, "meshwick_joint_fill", { id: "loose" });
    assert.equal(unrigged.ok, false);
    assert.match(unrigged.note, /with a rig/);
    const bone = applyTool(scene, "meshwick_joint_fill", { id: "body", bone: "Tail" });
    assert.equal(bone.ok, false);
    assert.match(bone.note, /no bone "Tail"/);
    const missing = applyTool(scene, "meshwick_joint_fill", { id: "nope" });
    assert.equal(missing.ok, false);
    assert.match(missing.note, /rigged mesh id/);
  });
});
