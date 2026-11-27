import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { createServer } from "vite";

let server;
let oldFileReader;
let applyTool;
let sanitizeScene;
let defaultScene;
let rigging;
let rigTemplates;
let lowpoly;
let assets;
let exportScene;
let THREE;

// Three assembles GLB output with FileReader; Node provides Blob but not FileReader.
class FileReaderStub {
  result = null;
  onloadend = null;
  onerror = null;

  readAsArrayBuffer(blob) {
    blob.arrayBuffer().then(
      (buffer) => {
        this.result = buffer;
        this.onloadend?.();
      },
      (error) => this.onerror?.(error),
    );
  }

  readAsDataURL(blob) {
    blob.arrayBuffer().then(
      (buffer) => {
        this.result = `data:${blob.type || "application/octet-stream"};base64,${Buffer.from(buffer).toString("base64")}`;
        this.onloadend?.();
      },
      (error) => this.onerror?.(error),
    );
  }
}

before(async () => {
  oldFileReader = globalThis.FileReader;
  globalThis.FileReader = FileReaderStub;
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
  const [opsModule, typesModule, riggingModule, rigTemplateModule, assetsModule, exportModule, lowpolyModule, threeModule] =
    await Promise.all([
      load("/src/lib/meshwick/ops.ts"),
      load("/src/lib/meshwick/types.ts"),
      load("/src/lib/meshwick/rigging.ts"),
      load("/src/lib/meshwick/rig-templates.ts"),
      load("/src/lib/meshwick/assets.ts"),
      load("/src/components/meshwick/export-scene.ts"),
      load("/src/lib/meshwick/lowpoly.ts"),
      import("three"),
    ]);
  applyTool = opsModule.applyTool;
  sanitizeScene = typesModule.sanitizeScene;
  defaultScene = typesModule.defaultScene;
  rigging = riggingModule;
  rigTemplates = rigTemplateModule;
  lowpoly = lowpolyModule;
  assets = assetsModule;
  exportScene = exportModule;
  THREE = threeModule;
});

after(async () => {
  await server?.close();
  globalThis.FileReader = oldFileReader;
});

function makeRiggedScene() {
  const added = applyTool(defaultScene(), "meshwick_add_primitive", { shape: "box" });
  assert.equal(added.scene.nodes.length, 1);
  const node = added.scene.nodes[0];
  const rigged = applyTool(added.scene, "meshwick_rig", {
    id: node.id,
    bones: 3,
    name: "Regression rig",
  });
  assert.equal(rigged.scene.rigs.length, 1);
  const first = applyTool(rigged.scene, "meshwick_pose", {
    id: node.id,
    bone: "Root",
    rotation: [20, 0, 0],
    time: 0,
  });
  const second = applyTool(first.scene, "meshwick_pose", {
    id: node.id,
    bone: "Spine",
    rotation: [0, 30, 0],
    time: 2,
  });
  return { node, scene: second.scene, rig: second.scene.rigs[0] };
}

function parseGlb(buffer) {
  const view = new DataView(buffer);
  assert.equal(view.getUint32(0, true), 0x46546c67);
  assert.equal(view.getUint32(4, true), 2);
  assert.equal(view.getUint32(16, true), 0x4e4f534a);
  const jsonLength = view.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 20, jsonLength)));
  const binHeader = 20 + jsonLength;
  assert.equal(view.getUint32(binHeader + 4, true), 0x004e4942);
  return { json, view, binOffset: binHeader + 8 };
}

const GLB_COMPONENTS = {
  5120: { bytes: 1, read: "getInt8", max: 127 },
  5121: { bytes: 1, read: "getUint8", max: 255 },
  5122: { bytes: 2, read: "getInt16", max: 32767 },
  5123: { bytes: 2, read: "getUint16", max: 65535 },
  5125: { bytes: 4, read: "getUint32" },
  5126: { bytes: 4, read: "getFloat32" },
};
const GLB_WIDTHS = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };

function readGlbAccessor(glb, accessorIndex) {
  const accessor = glb.json.accessors?.[accessorIndex];
  const bufferView = accessor ? glb.json.bufferViews?.[accessor.bufferView] : null;
  const component = accessor ? GLB_COMPONENTS[accessor.componentType] : null;
  const width = accessor ? GLB_WIDTHS[accessor.type] : null;
  assert.ok(accessor);
  assert.ok(bufferView);
  assert.ok(component);
  assert.ok(width);
  assert.equal(accessor.sparse, undefined);
  const stride = bufferView.byteStride ?? component.bytes * width;
  const base = glb.binOffset + (bufferView.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
  const values = [];
  for (let element = 0; element < accessor.count; element += 1) {
    for (let part = 0; part < width; part += 1) {
      let value = glb.view[component.read](base + element * stride + part * component.bytes, true);
      if (accessor.normalized) {
        value = component.max ? (component.read === "getInt8" || component.read === "getInt16" ? Math.max(value / component.max, -1) : value / component.max) : value;
      }
      values.push(value);
    }
  }
  return values;
}

function makeSkinnedRoot(rig) {
  const root = new THREE.Group();
  const node = new THREE.Group();
  node.userData.meshwickId = rig.nodeId;
  root.add(node);

  const geometry = new THREE.BoxGeometry(1, 2, 1);
  geometry.translate(0, 1, 0);
  const count = geometry.attributes.position.count;
  const skinIndex = new Uint16Array(count * 4);
  const skinWeight = new Float32Array(count * 4);
  for (let index = 0; index < count; index += 1) {
    skinIndex[index * 4] = 0;
    skinWeight[index * 4] = 1;
  }
  rigging.applyRigWeightOverrides(skinIndex, skinWeight, rig.weightOverrides, rig.bones);
  geometry.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(skinIndex, 4));
  geometry.setAttribute("skinWeight", new THREE.Float32BufferAttribute(skinWeight, 4));
  const vertexColors = new Float32Array(count * 3);
  for (let index = 0; index < count; index += 1) {
    vertexColors[index * 3] = 0.2;
    vertexColors[index * 3 + 1] = 0.4;
    vertexColors[index * 3 + 2] = 0.6;
  }
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(vertexColors, 3));

  const armature = new THREE.Group();
  armature.name = "regression armature";
  const bones = rig.bones.map((spec) => {
    const bone = new THREE.Bone();
    bone.name = rigging.rigBoneObjectName(rig, spec);
    bone.position.set(spec.offset[0], spec.offset[1], spec.offset[2]);
    return bone;
  });
  bones.forEach((bone, index) => {
    const parentId = rig.bones[index].parentId;
    const parentIndex = rig.bones.findIndex((spec) => spec.id === parentId);
    if (parentIndex >= 0) bones[parentIndex].add(bone);
  });
  armature.add(bones[0]);

  const mesh = new THREE.SkinnedMesh(geometry, new THREE.MeshStandardMaterial({ color: 0xc56a3a, vertexColors: true }));
  node.add(mesh);
  node.add(armature);
  root.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(bones);
  mesh.bind(skeleton);

  const helper = new THREE.SkeletonHelper(armature);
  helper.userData.meshwickHelper = true;
  armature.add(helper);
  return root;
}

describe("Meshwick rigging regression", () => {
  it("creates a bone chain and interpolates pose keys", () => {
    const { node } = makeRiggedScene();
    const rig = rigging.createDefaultRig(node, 3, "Test rig");
    assert.equal(rig.bones.length, 3);
    assert.deepEqual(
      rig.bones.map((bone) => bone.name),
      ["Root", "Spine", "Tip"],
    );
    assert.equal(rig.bones[1].parentId, rig.bones[0].id);
    assert.equal(rig.bones[2].parentId, rig.bones[1].id);

    const atZero = rigging.updateRigPose(rig, 0, "b0", [0, 0, 0]);
    const atTwo = rigging.updateRigPose(atZero, 2, "b0", [40, 0, 0]);
    assert.equal(atTwo.keys.length, 2);
    assert.deepEqual(rigging.sampleRigPose(atTwo, 1).b0, [20, 0, 0]);
    assert.deepEqual(rigging.sampleRigPose(atTwo, 3).b0, [40, 0, 0]);
    assert.equal(rigging.deleteRigPoseKey(atTwo, 2).keys.length, 1);
    assert.equal(rigging.clearRigPose(atTwo).keys.length, 0);
    assert.equal(rigging.resetRigPose(atTwo).keys.length, 0);
  });

  it("reads selected-bone influence and maps it to heat colors", () => {
    const skinIndex = new Uint16Array([0, 1, 0, 0, 1, 0, 0, 0]);
    const skinWeight = new Float32Array([0.75, 0.25, 0, 0, 0.5, 0.5, 0, 0]);
    assert.equal(rigging.boneWeightAt(skinIndex, skinWeight, 0, 0), 0.75);
    assert.equal(rigging.boneWeightAt(skinIndex, skinWeight, 0, 1), 0.25);
    assert.equal(rigging.boneWeightAt(skinIndex, skinWeight, 1, 1), 0.5);
    assert.equal(rigging.boneWeightAt(skinIndex, skinWeight, 1, 2), 0);

    const none = rigging.weightHeatColor(0);
    const full = rigging.weightHeatColor(1);
    assert.ok(none[2] > none[0]);
    assert.ok(full[0] > full[2]);
    assert.deepEqual(rigging.weightHeatColor(-1), none);
    assert.deepEqual(rigging.weightHeatColor(2), full);
    assert.deepEqual(rigging.weightHeatColor(Number.NaN), none);
  });

  it("applies, paints, and reads normalized vertex weight overrides", () => {
    const bones = [
      { id: "b0", name: "Root", offset: [0, 0, 0], length: 1, rotation: [0, 0, 0] },
      { id: "b1", name: "Tip", parentId: "b0", offset: [0, 1, 0], length: 1, rotation: [0, 0, 0] },
      { id: "b2", name: "Extra", parentId: "b1", offset: [0, 1, 0], length: 1, rotation: [0, 0, 0] },
    ];
    const skinIndex = new Uint16Array(8);
    const skinWeight = new Float32Array(8);
    skinIndex[0] = 0;
    skinWeight[0] = 1;
    skinIndex[4] = 0;
    skinWeight[4] = 1;
    assert.equal(rigging.paintRigVertexWeight(skinIndex, skinWeight, 0, 1, 0.5), true);
    assert.equal(rigging.boneWeightAt(skinIndex, skinWeight, 0, 0), 0.5);
    assert.equal(rigging.boneWeightAt(skinIndex, skinWeight, 0, 1), 0.5);

    const painted = rigging.readRigVertexWeight(skinIndex, skinWeight, 0, bones);
    assert.equal(painted.vertex, 0);
    assert.deepEqual(new Set(painted.boneIds), new Set(["b0", "b1"]));
    assert.equal(painted.weights.reduce((sum, weight) => sum + weight, 0), 1);

    rigging.applyRigWeightOverrides(
      skinIndex,
      skinWeight,
      [{ vertex: 1, boneIds: ["b2", "b0"], weights: [3, 1] }],
      bones,
    );
    assert.equal(rigging.boneWeightAt(skinIndex, skinWeight, 1, 2), 0.75);
    assert.equal(rigging.boneWeightAt(skinIndex, skinWeight, 1, 0), 0.25);

    const sole = new Uint16Array(4);
    const soleWeight = new Float32Array(4);
    sole[0] = 0;
    soleWeight[0] = 1;
    assert.equal(rigging.paintRigVertexWeight(sole, soleWeight, 0, 0, -0.8), false);
    assert.equal(rigging.boneWeightAt(sole, soleWeight, 0, 0), 1);
  });

  it("sanitizes painted weight overrides", () => {
    const { scene, rig } = makeRiggedScene();
    const clean = sanitizeScene({
      ...scene,
      rigs: [
        {
          ...rig,
          weightOverrides: [
            { vertex: 4, boneIds: [rig.bones[0].id, "missing"], weights: [3, 1] },
            { vertex: 4, boneIds: [rig.bones[1].id, rig.bones[0].id], weights: [2, 2] },
            { vertex: 2, boneIds: [rig.bones[2].id], weights: [0.25] },
            { vertex: -1, boneIds: [rig.bones[0].id], weights: [1] },
            { vertex: 5, boneIds: ["missing"], weights: [1] },
          ],
        },
      ],
    });
    assert.deepEqual(clean.rigs[0].weightOverrides, [
      { vertex: 2, boneIds: [rig.bones[2].id], weights: [1] },
      { vertex: 4, boneIds: [rig.bones[1].id, rig.bones[0].id], weights: [0.5, 0.5] },
    ]);
  });

  it("fits humanoid and quadruped templates to a mesh's bounds", () => {
    const added = applyTool(defaultScene(), "meshwick_add_lowpoly", { preset: "hero" });
    const node = added.scene.nodes[0];

    const humanoid = rigTemplates.createTemplateRig(node, "humanoid", "Humanoid test");
    assert.equal(humanoid.bones.length, 11);
    assert.equal(new Set(humanoid.bones.map((bone) => bone.id)).size, 11);
    assert.ok(humanoid.bones.some((bone) => bone.id === "forearmL" && bone.parentId === "armL"));
    const heads = rigging.rigBindHeads(humanoid);
    assert.ok(heads.get("head")[1] > heads.get("spine")[1]);
    assert.ok(heads.get("shinL")[1] < heads.get("hips")[1]);
    assert.ok(heads.get("armR")[0] > heads.get("spine")[0]);

    const quadruped = rigTemplates.createTemplateRig(node, "quadruped", "Quadruped test");
    assert.equal(quadruped.bones.length, 12);
    for (const leg of ["legFL", "legFR", "legBL", "legBR"]) {
      assert.ok(quadruped.bones.some((bone) => bone.id === leg), `${leg} exists`);
      assert.ok(quadruped.bones.some((bone) => bone.id === `shin${leg.slice(3)}` && bone.parentId === leg));
    }
    const quadHeads = rigging.rigBindHeads(quadruped);
    assert.ok(quadHeads.get("head")[2] > quadHeads.get("body")[2], "head sits in front of the body");

    const rigged = applyTool(added.scene, "meshwick_rig", { id: node.id, template: "humanoid" });
    assert.notEqual(rigged.ok, false);
    assert.equal(rigged.scene.rigs[0].bones.length, 11);
    assert.match(rigged.note, /humanoid template/);

    const posed = applyTool(rigged.scene, "meshwick_pose_preset", { id: node.id, preset: "wave" });
    assert.notEqual(posed.ok, false);
    const wave = posed.scene.rigs[0];
    assert.equal(wave.keys.length, 0);
    assert.ok(wave.bones.find((bone) => bone.id === "armR").rotation[2] > 90);

    const walked = applyTool(posed.scene, "meshwick_pose_preset", { id: node.id, preset: "walk" });
    const thigh = walked.scene.rigs[0].bones.find((bone) => bone.id === "thighL");
    assert.ok(thigh.rotation[0] < 0);
    assert.ok(walked.scene.rigs[0].bones.find((bone) => bone.id === "thighR").rotation[0] > 0);

    const chained = applyTool(added.scene, "meshwick_rig", { id: node.id, bones: 3 });
    const refused = applyTool(chained.scene, "meshwick_pose_preset", { id: node.id, preset: "walk" });
    assert.equal(refused.ok, false);
    assert.match(refused.note, /humanoid or quadruped rig/);
    assert.equal(applyTool(added.scene, "meshwick_rig", { id: node.id, template: "dragon" }).ok, false);
  });

  it("creates, caps, sanitizes, and deletes rigs through scene operations", () => {
    const { node, scene } = makeRiggedScene();
    assert.equal(scene.rigs.length, 1);
    assert.equal(scene.rigs[0].keys.length, 2);
    assert.equal(
      applyTool(scene, "meshwick_pose", { id: node.id, bone: "missing", rotation: [0, 0, 0] }).ok,
      false,
    );

    const recapped = applyTool(scene, "meshwick_rig", { id: node.id, bones: 99, name: "Capped rig" });
    assert.equal(recapped.scene.rigs[0].bones.length, 12);
    assert.equal(recapped.scene.rigs[0].keys.length, 0);

    const clamped = sanitizeScene({
      ...scene,
      rigs: [{ ...scene.rigs[0], keys: [{ t: 99, pose: { b0: [900, 0, 0] } }] }],
    });
    assert.equal(clamped.rigs[0].keys[0].t, 4);
    assert.deepEqual(clamped.rigs[0].keys[0].pose.b0, [720, 0, 0]);

    const orphaned = sanitizeScene({ ...scene, rigs: [{ ...scene.rigs[0], nodeId: "missing" }] });
    assert.equal(orphaned.rigs.length, 0);
    const deleted = applyTool(scene, "meshwick_delete", { id: node.id });
    assert.equal(deleted.scene.rigs.length, 0);
    assert.equal(applyTool(scene, "meshwick_clear", {}).scene.rigs.length, 0);
  });

  it("keeps rig data through prefab validation and instantiation", () => {
    const { node, scene, rig } = makeRiggedScene();
    scene.rigs[0].weightOverrides = [
      { vertex: 1, boneIds: [rig.bones[0].id, rig.bones[1].id], weights: [0.75, 0.25] },
    ];
    const saved = assets.assetFromScene(scene, [node.id], "Rigged prefab");
    assert.ok(saved.asset);
    assert.equal(saved.asset.rigs.length, 1);
    assert.equal(saved.asset.rigs[0].keys.length, 2);
    assert.equal(saved.asset.rigs[0].weightOverrides.length, 1);

    const validated = assets.sanitizeAssets(JSON.parse(JSON.stringify([saved.asset])));
    assert.equal(validated.length, 1);
    assert.equal(validated[0].rigs.length, 1);
    assert.equal(validated[0].rigs[0].nodeId, node.id);

    const placed = assets.instantiateAsset(scene, validated[0], [3, 0, 3]);
    assert.equal(placed.error, undefined);
    assert.equal(placed.scene.nodes.length, 2);
    assert.equal(placed.scene.rigs.length, 2);
    const placedRig = placed.scene.rigs.find((item) => item.id !== rig.id);
    const placedNode = placed.scene.nodes.find((item) => item.id === placedRig?.nodeId);
    assert.ok(placedRig);
    assert.ok(placedNode);
    assert.notEqual(placedRig.nodeId, node.id);
    assert.equal(placedRig.keys.length, 2);
    assert.equal(placedRig.weightOverrides.length, 1);
    assert.deepEqual(
      placedRig.keys.map((key) => key.t),
      [0, 2],
    );
    assert.deepEqual(placedNode.position, [3, 0, 3]);

    const reloaded = sanitizeScene(JSON.parse(JSON.stringify(placed.scene)));
    assert.equal(reloaded.rigs.length, 2);
    assert.equal(reloaded.rigs.find((item) => item.id === placedRig.id)?.keys.length, 2);
  });

  it("exports painted weights, joints, and bone tracks while ignoring viewport helpers", async () => {
    const { scene, rig } = makeRiggedScene();
    const paintedVertex = 3;
    const paintedRig = {
      ...rig,
      weightOverrides: [
        { vertex: paintedVertex, boneIds: [rig.bones[1].id, rig.bones[0].id], weights: [0.8, 0.2] },
      ],
    };
    const root = makeSkinnedRoot(paintedRig);
    const oldDocument = globalThis.document;
    const oldCreate = URL.createObjectURL;
    const oldRevoke = URL.revokeObjectURL;
    let resolveBlob;
    const captured = new Promise((resolve) => {
      resolveBlob = resolve;
    });
    globalThis.document = {
      createElement: () => ({ href: "", download: "", click() {} }),
    };
    URL.createObjectURL = (blob) => {
      resolveBlob(blob);
      return "blob:meshwick-rig-test";
    };
    URL.revokeObjectURL = () => {};
    let timeoutHandle;

    try {
      exportScene.setExportRoot(root);
      exportScene.exportGlb("rig-test.glb", [rig.nodeId], scene.animation, [paintedRig]);
      const timeout = new Promise((_, reject) => {
        timeoutHandle = setTimeout(() => reject(new Error("GLB export timed out")), 8000);
      });
      const blob = await Promise.race([captured, timeout]);
      assert.equal(blob.type, "model/gltf-binary");
      const glb = parseGlb(await blob.arrayBuffer());
      const { json } = glb;

      assert.equal(json.skins?.length, 1);
      assert.equal(json.skins[0].joints.length, rig.bones.length);
      assert.equal(typeof json.skins[0].inverseBindMatrices, "number");
      const attributes = json.meshes?.[0]?.primitives?.[0]?.attributes;
      assert.ok(attributes);
      assert.equal(typeof attributes.JOINTS_0, "number");
      assert.equal(typeof attributes.WEIGHTS_0, "number");
      assert.equal(typeof attributes.COLOR_0, "number");

      const joints = readGlbAccessor(glb, attributes.JOINTS_0);
      const weights = readGlbAccessor(glb, attributes.WEIGHTS_0);
      const paintedOffset = paintedVertex * 4;
      assert.deepEqual(joints.slice(paintedOffset, paintedOffset + 4), [1, 0, 0, 0]);
      assert.deepEqual(weights.slice(paintedOffset, paintedOffset + 4), [0.800000011920929, 0.20000000298023224, 0, 0]);
      const untouchedOffset = 0;
      assert.deepEqual(joints.slice(untouchedOffset, untouchedOffset + 4), [0, 0, 0, 0]);
      assert.deepEqual(weights.slice(untouchedOffset, untouchedOffset + 4), [1, 0, 0, 0]);

      const exportedColors = readGlbAccessor(glb, attributes.COLOR_0);
      assert.ok(Math.abs(exportedColors[0] - 0.2) < 0.02);
      assert.ok(Math.abs(exportedColors[1] - 0.4) < 0.02);
      assert.ok(Math.abs(exportedColors[2] - 0.6) < 0.02);

      const nodeNames = new Set((json.nodes ?? []).map((node) => node.name));
      for (const bone of rig.bones) assert.ok(nodeNames.has(rigging.rigBoneObjectName(rig, bone)));

      assert.equal(json.animations?.length, 1);
      assert.equal(json.animations[0].channels.length, rig.bones.length);
      const boneNames = new Set(rig.bones.map((bone) => rigging.rigBoneObjectName(rig, bone)));
      for (const channel of json.animations[0].channels) {
        assert.equal(channel.target.path, "rotation");
        assert.ok(boneNames.has(json.nodes[channel.target.node]?.name));
        const sampler = json.animations[0].samplers[channel.sampler];
        assert.equal(json.accessors[sampler.input].count, 2);
      }
    } finally {
      clearTimeout(timeoutHandle);
      exportScene.setExportRoot(null);
      globalThis.document = oldDocument;
      URL.createObjectURL = oldCreate;
      URL.revokeObjectURL = oldRevoke;
    }
  });
});

describe("Meshwick character builder", () => {
  function soldier(args = {}) {
    const built = applyTool(defaultScene(), "meshwick_add_character", { preset: "soldier", ...args });
    assert.equal(built.ok, undefined);
    return built.scene;
  }

  it("adds one vertex-coloured skinned humanoid with an eleven-bone rig", () => {
    const scene = soldier();
    assert.equal(scene.nodes.length, 1);
    assert.equal(scene.rigs.length, 1);
    const node = scene.nodes[0];
    const rig = scene.rigs[0];
    assert.equal(node.kind, "lowpoly");
    assert.equal(node.shape, "custom");
    assert.equal(rig.nodeId, node.id);
    assert.equal(rig.bones.length, 11);
    assert.equal(new Set(rig.bones.map((bone) => bone.id)).size, 11);
    assert.deepEqual(
      rig.bones.filter((bone) => !bone.parentId).map((bone) => bone.name),
      ["Hips"],
    );
    for (const id of ["head", "armL", "forearmR", "thighL", "shinR"]) {
      assert.ok(rig.bones.some((bone) => bone.id === id));
    }
    assert.equal(node.mesh.colors.length, node.mesh.positions.length);
    assert.ok(node.mesh.indices.length / 3 > 200);
    assert.ok(rig.weightOverrides.length > 0);
  });

  it("keeps colours, bones and painted weights through a round trip", () => {
    const scene = soldier();
    const clean = sanitizeScene(JSON.parse(JSON.stringify(scene)));
    assert.equal(clean.rigs.length, 1);
    assert.equal(clean.rigs[0].bones.length, 11);
    assert.equal(clean.nodes[0].mesh.colors.length, clean.nodes[0].mesh.positions.length);
    assert.equal(clean.rigs[0].weightOverrides.length, scene.rigs[0].weightOverrides.length);
  });

  it("maps rigid part weights onto the faceted vertex order", () => {
    const scene = soldier();
    const node = scene.nodes[0];
    const rig = scene.rigs[0];
    const flat = lowpoly.facetMesh(node.mesh);
    assert.ok(flat.colors);
    const facetCount = flat.positions.length / 3;
    assert.equal(flat.colors.length, facetCount * 3);
    const sourceIndex = node.mesh.indices[0] * 3;
    for (let channel = 0; channel < 3; channel += 1) {
      assert.ok(Math.abs(flat.colors[channel] - node.mesh.colors[sourceIndex + channel]) < 1e-6);
    }
    const boneIds = new Set(rig.bones.map((bone) => bone.id));
    for (const override of rig.weightOverrides) {
      assert.ok(override.vertex >= 0 && override.vertex < facetCount);
      assert.equal(override.boneIds.length, 1);
      assert.ok(boneIds.has(override.boneIds[0]));
      assert.deepEqual(override.weights, [1]);
    }
  });

  it("scales the body with height and build", () => {
    const scene = soldier({ height: 2.2, build: 1.2 });
    const positions = scene.nodes[0].mesh.positions;
    const ys = positions.filter((_, index) => index % 3 === 1);
    const xs = positions.filter((_, index) => index % 3 === 0);
    assert.ok(Math.abs(Math.min(...ys)) < 1e-6);
    assert.ok(Math.abs(Math.max(...ys) - Math.min(...ys) - 2.2) < 0.08);
    assert.ok(Math.max(...xs) - Math.min(...xs) > 0.7);
  });
});
