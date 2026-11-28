import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { createServer } from "vite";

let server;
let mergeModelGeometry;
let canRigNode;
let attachSkin;
let applyTool;
let defaultScene;
let THREE;

before(async () => {
  server = await createServer({
    configFile: false,
    root: process.cwd(),
    appType: "custom",
    logLevel: "error",
    resolve: {
      alias: { "@": path.resolve(process.cwd(), "src") },
    },
    server: { middlewareMode: true },
  });
  const load = (id) => server.ssrLoadModule(id);
  const [importModule, riggingModule, skinModule, opsModule, typesModule, threeModule] = await Promise.all([
    load("/src/lib/meshwick/import-model.ts"),
    load("/src/lib/meshwick/rigging.ts"),
    load("/src/lib/meshwick/skin.ts"),
    load("/src/lib/meshwick/ops.ts"),
    load("/src/lib/meshwick/types.ts"),
    import("three"),
  ]);
  mergeModelGeometry = importModule.mergeModelGeometry;
  canRigNode = riggingModule.canRigNode;
  attachSkin = skinModule.attachSkin;
  applyTool = opsModule.applyTool;
  defaultScene = typesModule.defaultScene;
  THREE = threeModule;
});

after(async () => {
  await server?.close();
});

/** A two-material mesh plus a nested group, which is what a GLB import looks like. */
function makeHierarchy() {
  const root = new THREE.Group();
  const bodyMaterial = new THREE.MeshStandardMaterial({ name: "Body" });
  const topMaterial = new THREE.MeshStandardMaterial({ name: "Top" });
  const bottomMaterial = new THREE.MeshStandardMaterial({ name: "Bottom" });

  const body = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), bodyMaterial);
  body.position.set(2, 0, 0);
  root.add(body);

  const split = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), [topMaterial, bottomMaterial]);
  split.geometry.clearGroups();
  split.geometry.addGroup(0, 18, 0);
  split.geometry.addGroup(18, 18, 1);
  split.position.set(-1, 1, 0);
  root.add(split);

  const nested = new THREE.Group();
  nested.position.set(0, 2, 3);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.3, 8, 6), new THREE.MeshStandardMaterial({ name: "Head" }));
  nested.add(head);
  root.add(nested);

  return root;
}

function modelNode(overrides = {}) {
  const added = applyTool(defaultScene(), "meshwick_add_primitive", { shape: "box" });
  const node = added.scene.nodes[0];
  return {
    scene: {
      ...added.scene,
      nodes: [
        {
          ...node,
          kind: "model",
          shape: "model",
          model: {
            name: "robot",
            format: "glb",
            source: "data:model/gltf-binary;base64,AA==",
            size: [1, 2, 1],
            triangles: 36,
            materialSlots: [{ id: "slot-0", name: "Body", color: "#ffffff" }],
          },
          ...overrides,
        },
      ],
    },
    nodeId: node.id,
  };
}

describe("mergeModelGeometry", () => {
  it("flattens the hierarchy into one geometry with a group per material slot", () => {
    const { geometry, materials } = mergeModelGeometry(makeHierarchy());
    assert.deepEqual(materials.map((material) => material.name), ["Body", "Top", "Bottom", "Head"]);

    const position = geometry.getAttribute("position");
    const normal = geometry.getAttribute("normal");
    const uv = geometry.getAttribute("uv");
    assert.ok(position && normal && uv);
    assert.equal(position.count, geometry.groups.reduce((sum, group) => sum + group.count, 0));
    assert.equal(normal.count, position.count);
    assert.equal(uv.count, position.count);

    assert.equal(geometry.groups.length, 4);
    assert.deepEqual(geometry.groups.map((group) => group.materialIndex), [0, 1, 2, 3]);
    let cursor = 0;
    for (const group of geometry.groups) {
      assert.equal(group.start, cursor);
      cursor += group.count;
    }

    for (let vertex = 0; vertex < normal.count; vertex += 1) {
      const length = Math.hypot(normal.getX(vertex), normal.getY(vertex), normal.getZ(vertex));
      assert.ok(Math.abs(length - 1) < 1e-5);
    }
  });

  it("bakes nested transforms into the node-local frame", () => {
    const { geometry } = mergeModelGeometry(makeHierarchy());
    const position = geometry.getAttribute("position");
    let minX = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let maxZ = -Infinity;
    for (let vertex = 0; vertex < position.count; vertex += 1) {
      minX = Math.min(minX, position.getX(vertex));
      maxX = Math.max(maxX, position.getX(vertex));
      maxY = Math.max(maxY, position.getY(vertex));
      maxZ = Math.max(maxZ, position.getZ(vertex));
    }
    // The offset box reaches x = 2.5, the split box reaches x = -1.5,
    // and the nested sphere sits at y = 2 / z = 3.
    assert.ok(Math.abs(maxX - 2.5) < 1e-5);
    assert.ok(Math.abs(minX + 1.5) < 1e-5);
    assert.ok(Math.abs(maxY - 2.3) < 1e-5);
    assert.ok(Math.abs(maxZ - 3.3) < 1e-5);
  });
});

describe("imported-model rigging", () => {
  it("allows models while kits and planes stay excluded", () => {
    const { scene } = modelNode();
    const model = scene.nodes[0];
    assert.equal(canRigNode(model), true);
    assert.equal(canRigNode({ ...model, kind: "kit", shape: "crate", model: undefined }), false);
    assert.equal(canRigNode({ ...model, kind: "primitive", shape: "plane", model: undefined }), false);
  });

  it("skins every merged vertex with normalized weights", () => {
    const { geometry } = mergeModelGeometry(makeHierarchy());
    const bones = [
      { id: "b0", name: "Root", offset: [0, 0, 0], length: 1, rotation: [0, 0, 0] },
      { id: "b1", name: "Spine", parentId: "b0", offset: [0, 1, 0], length: 1, rotation: [0, 0, 0] },
      { id: "b2", name: "Tip", parentId: "b1", offset: [0, 1, 0], length: 1, rotation: [0, 0, 0] },
    ];
    attachSkin(geometry, bones);
    const skinIndex = geometry.getAttribute("skinIndex");
    const skinWeight = geometry.getAttribute("skinWeight");
    const position = geometry.getAttribute("position");
    assert.ok(skinIndex && skinWeight);
    assert.equal(skinIndex.count, position.count);
    assert.equal(skinWeight.count, position.count);
    for (let vertex = 0; vertex < position.count; vertex += 1) {
      let total = 0;
      for (let slot = 0; slot < 4; slot += 1) {
        const index = skinIndex.array[vertex * 4 + slot];
        assert.ok(index >= 0 && index < bones.length);
        total += skinWeight.array[vertex * 4 + slot];
      }
      assert.ok(Math.abs(total - 1) < 1e-5);
    }
  });

  it("creates a rig on an imported model node", () => {
    const { scene, nodeId } = modelNode();
    const rigged = applyTool(scene, "meshwick_rig", { id: nodeId, template: "humanoid" });
    assert.equal(rigged.ok, undefined);
    assert.equal(rigged.scene.rigs.length, 1);
    assert.equal(rigged.scene.rigs[0].bones.length, 11);
    assert.match(rigged.note, /rigged robot|rigged .* 11 bones/);
  });

  it("still refuses kits", () => {
    const { scene, nodeId } = modelNode({ kind: "kit", shape: "crate", model: undefined });
    const rejected = applyTool(scene, "meshwick_rig", { id: nodeId });
    assert.equal(rejected.ok, false);
    assert.match(rejected.note, /kits and planes/);
  });
});
