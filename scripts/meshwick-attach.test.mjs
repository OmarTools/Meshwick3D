import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { createServer } from "vite";

let server;
let applyTool;
let defaultScene;
let material;

function rig(keys = []) {
  return {
    id: "rig1",
    name: "Hero rig",
    nodeId: "hero",
    bones: [
      { id: "b0", name: "Root", offset: [0, 0, 0], length: 1, rotation: [0, 0, 0] },
      { id: "b1", name: "Spine", parentId: "b0", offset: [0, 1, 0], length: 0.5, rotation: [0, 0, 0] },
      { id: "b2", name: "Hand.R", parentId: "b1", offset: [0, 0.5, 0], length: 0.2, rotation: [0, 0, 0] },
    ],
    keys,
  };
}

function node(id, position = [0, 0, 0], rotation = [0, 0, 0]) {
  return {
    id,
    name: id,
    kind: "lowpoly",
    shape: "custom",
    params: {},
    position,
    rotation,
    scale: [1, 1, 1],
    pivot: [0, 0, 0],
    material: material({ color: "#8a8a8a" }),
    visible: true,
    mesh: {
      positions: [-0.1, 0, -0.1, 0.1, 0, -0.1, 0.1, 0, 0.1, -0.1, 0, 0.1],
      indices: [0, 2, 1, 0, 3, 2],
    },
  };
}

function sceneWith(nodes, rigs = [rig()]) {
  return { ...defaultScene(), nodes, rigs };
}

const near = (actual, expected, epsilon = 1e-3) => Math.abs(actual - expected) <= epsilon;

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

describe("Meshwick attach", () => {
  it("places a prop at a bone head and keeps the scene size", () => {
    const scene = sceneWith([node("hero"), node("sword", [5, 0, 0])]);
    const result = applyTool(scene, "meshwick_attach", { id: "sword", rig: "rig1", bone: "Hand.R" });
    assert.notEqual(result.ok, false, result.note);
    assert.equal(result.scene.nodes.length, 2, "attach moves the prop, it does not add nodes");
    const sword = result.scene.nodes.find((item) => item.id === "sword");
    assert.ok(near(sword.position[0], 0) && near(sword.position[1], 1.5) && near(sword.position[2], 0), JSON.stringify(sword.position));
    assert.ok(near(sword.rotation[0], 0) && near(sword.rotation[1], 0) && near(sword.rotation[2], 0));
    assert.match(result.note, /socketed to Hero rig:Hand\.R/);
    assert.equal(result.scene.nodes.find((item) => item.id === "hero").position[0], 0, "the rig node is untouched");
  });

  it("matches bone names loosely and accepts ids", () => {
    const scene = sceneWith([node("hero"), node("pack")]);
    const byName = applyTool(scene, "meshwick_attach", { id: "pack", rig: "rig1", bone: "spine" });
    assert.notEqual(byName.ok, false, byName.note);
    assert.ok(near(byName.scene.nodes.find((item) => item.id === "pack").position[1], 1));

    const byId = applyTool(scene, "meshwick_attach", { id: "pack", rig: "hero", bone: "b2" });
    assert.notEqual(byId.ok, false, byId.note);
    const pack = byId.scene.nodes.find((item) => item.id === "pack");
    assert.ok(near(pack.position[1], 1.5), JSON.stringify(pack.position));
  });

  it("follows the sampled pose and the rigged node transform", () => {
    const turned = rig([{ t: 0, pose: { b0: [0, 0, 90] } }]);
    const scene = sceneWith([node("hero"), node("sword")], [turned]);
    const result = applyTool(scene, "meshwick_attach", { id: "sword", rig: "rig1", bone: "Hand.R" });
    assert.notEqual(result.ok, false, result.note);
    const sword = result.scene.nodes.find((item) => item.id === "sword");
    assert.ok(near(sword.position[0], -1.5) && near(sword.position[1], 0), JSON.stringify(sword.position));
    assert.ok(near(sword.rotation[2], 90), JSON.stringify(sword.rotation));

    const moved = sceneWith([node("hero", [10, 0, 0], [0, 90, 0]), node("sword")], [turned]);
    const placed = applyTool(moved, "meshwick_attach", { id: "sword", rig: "rig1", bone: "Hand.R" });
    assert.notEqual(placed.ok, false, placed.note);
    const movedSword = placed.scene.nodes.find((item) => item.id === "sword");
    assert.ok(near(movedSword.position[0], 10) && near(movedSword.position[2], 1.5), JSON.stringify(movedSword.position));
  });

  it("offsets along the bone and samples another time", () => {
    const keyed = rig([
      { t: 0, pose: { b0: [0, 0, 0] } },
      { t: 2, pose: { b0: [0, 0, 90] } },
    ]);
    const scene = sceneWith([node("hero"), node("torch")], [keyed]);
    const straight = applyTool(scene, "meshwick_attach", { id: "torch", rig: "rig1", bone: "Hand.R", time: 0, offset: [0.2, 0, 0] });
    assert.notEqual(straight.ok, false, straight.note);
    const torch = straight.scene.nodes.find((item) => item.id === "torch");
    assert.ok(near(torch.position[0], 0.2) && near(torch.position[1], 1.5), JSON.stringify(torch.position));

    const turned = applyTool(scene, "meshwick_attach", { id: "torch", rig: "rig1", bone: "Hand.R", time: 2, offset: [0.2, 0, 0] });
    assert.notEqual(turned.ok, false, turned.note);
    const later = turned.scene.nodes.find((item) => item.id === "torch");
    assert.ok(near(later.position[0], -1.5) && near(later.position[1], 0.2), JSON.stringify(later.position));
    assert.ok(near(later.rotation[2], 90), JSON.stringify(later.rotation));
  });

  it("refuses unknown props, rigs, and bones", () => {
    const scene = sceneWith([node("hero")]);
    const prop = applyTool(scene, "meshwick_attach", { id: "nope", rig: "rig1", bone: "Hand.R" });
    assert.equal(prop.ok, false);
    assert.match(prop.note, /prop id/);
    const rigMissing = applyTool(scene, "meshwick_attach", { id: "hero", rig: "rig404", bone: "Hand.R" });
    assert.equal(rigMissing.ok, false);
    assert.match(rigMissing.note, /rig id/);
    const boneMissing = applyTool(scene, "meshwick_attach", { id: "hero", rig: "rig1", bone: "tail" });
    assert.equal(boneMissing.ok, false);
    assert.match(boneMissing.note, /no bone "tail"/);
    assert.match(boneMissing.note, /Hand\.R/);
    const self = applyTool(scene, "meshwick_attach", { id: "hero", rig: "rig1", bone: "Hand.R" });
    assert.equal(self.ok, false);
    assert.match(self.note, /into itself/);
  });
});
