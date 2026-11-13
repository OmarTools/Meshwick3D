import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { createServer } from "vite";
import * as THREE from "three";

let server;
let fracture;
let applyTool;
let defaultScene;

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

function boxCorners() {
  return CORNERS.map(([x, y, z]) => [x * 0.5, (y + 1) * 0.5, z * 0.5]);
}

function localRange(mesh, axis) {
  let min = Infinity;
  let max = -Infinity;
  for (let i = axis; i < mesh.positions.length; i += 3) {
    if (mesh.positions[i] < min) min = mesh.positions[i];
    if (mesh.positions[i] > max) max = mesh.positions[i];
  }
  return { min, max };
}

function edgeCounts(mesh) {
  const at = (vertex) =>
    [0, 1, 2]
      .map((axis) => Math.round(mesh.positions[vertex * 3 + axis] * 1e4) / 1e4)
      .join(",");
  const counts = new Map();
  for (let t = 0; t < mesh.indices.length; t += 3) {
    for (const [i, j] of [[0, 1], [1, 2], [2, 0]]) {
      const a = at(mesh.indices[t + i]);
      const b = at(mesh.indices[t + j]);
      const key = a < b ? `${a}|${b}` : `${b}|${a}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  return counts;
}

function watertight(mesh) {
  const counts = [...edgeCounts(mesh).values()];
  return mesh.indices.length > 0 && counts.length > 0 && counts.every((count) => count === 2);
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
  const [fractureModule, opsModule, typesModule] = await Promise.all([
    load("/src/lib/meshwick/fracture.ts"),
    load("/src/lib/meshwick/ops.ts"),
    load("/src/lib/meshwick/types.ts"),
  ]);
  fracture = fractureModule;
  applyTool = opsModule.applyTool;
  defaultScene = typesModule.defaultScene;
});

after(async () => {
  await server?.close();
});

function addBox() {
  const added = applyTool(defaultScene(), "meshwick_add_lowpoly", {
    vertices: boxCorners(),
    faces: FACES,
    name: "Block",
  });
  assert.ok(added.ok !== false, added.note);
  return added;
}

describe("Meshwick plane cut", () => {
  it("splits a closed box into two watertight halves", () => {
    const source = boxMesh();
    const result = fracture.cutMesh(source, { axis: "y" });
    assert.ok(result.pieces, result.error);
    assert.equal(result.pieces.length, 2);
    for (const piece of result.pieces) {
      assert.ok(watertight(piece), "each half should be closed");
      assert.ok(piece.indices.length / 3 > source.indices.length / 3 / 2, "each half keeps its share of faces");
    }
    const upper = localRange(result.pieces[0], 1);
    const lower = localRange(result.pieces[1], 1);
    assert.ok(Math.abs(upper.min - 0.5) < 1e-6);
    assert.ok(Math.abs(lower.max - 0.5) < 1e-6);
  });

  it("keeps vertex colours on the cut geometry", () => {
    const source = boxMesh();
    source.colors = CORNERS.flatMap(([x, y]) => [x > 0 ? 1 : 0, y > 0 ? 1 : 0, 0.4]);
    const result = fracture.cutMesh(source, { axis: "x", offset: 0 });
    assert.ok(result.pieces, result.error);
    for (const piece of result.pieces) assert.equal(piece.colors.length, piece.positions.length);
  });

  it("rejects a plane that misses the mesh", () => {
    const result = fracture.cutMesh(boxMesh(), { axis: "y", offset: 4 });
    assert.equal(result.pieces, undefined);
    assert.match(result.error, /misses the mesh/);
  });
});

describe("Meshwick shatter", () => {
  it("breaks a box into radial wedges that stay inside it", () => {
    const source = boxMesh();
    const result = fracture.shatterMesh(source, { style: "radial", pieces: 4 });
    assert.ok(result.pieces, result.error);
    assert.equal(result.pieces.length, 4);
    for (const piece of result.pieces) {
      assert.ok(piece.indices.length > 0);
      const x = localRange(piece, 0);
      const y = localRange(piece, 1);
      assert.ok(x.min >= -0.5 - 1e-6 && x.max <= 0.5 + 1e-6);
      assert.ok(y.min >= 0 - 1e-6 && y.max <= 1 + 1e-6);
    }
  });

  it("slices slabs along the chosen axis", () => {
    const result = fracture.shatterMesh(boxMesh(), { style: "slab", axis: "y", pieces: 3 });
    assert.ok(result.pieces, result.error);
    assert.equal(result.pieces.length, 3);
    const ranges = result.pieces.map((piece) => localRange(piece, 1)).sort((a, b) => a.min - b.min);
    assert.ok(Math.abs(ranges[0].min - 0) < 1e-6);
    assert.ok(Math.abs(ranges[2].max - 1) < 1e-6);
    assert.ok(Math.abs(ranges[0].max - ranges[1].min) < 1e-6);
  });

  it("repeats a voronoi layout for the same seed and varies it otherwise", () => {
    const first = fracture.shatterMesh(boxMesh(), { style: "voronoi", pieces: 4, seed: 3 });
    const again = fracture.shatterMesh(boxMesh(), { style: "voronoi", pieces: 4, seed: 3 });
    const other = fracture.shatterMesh(boxMesh(), { style: "voronoi", pieces: 4, seed: 8 });
    assert.ok(first.pieces && again.pieces && other.pieces);
    assert.deepEqual(
      first.pieces.map((piece) => piece.positions.length),
      again.pieces.map((piece) => piece.positions.length),
    );
    assert.notDeepEqual(
      first.pieces.map((piece) => piece.positions.slice(0, 9)),
      other.pieces.map((piece) => piece.positions.slice(0, 9)),
    );
  });
});

describe("Meshwick fracture scene integration", () => {
  it("replaces the node with two named pieces that keep the break in place", () => {
    const added = addBox();
    const node = added.scene.nodes[0];
    const result = applyTool(added.scene, "meshwick_cut", { id: node.id, axis: "y" });
    assert.ok(result.ok !== false, result.note);
    assert.equal(result.scene.nodes.length, 2);
    assert.ok(!result.scene.nodes.some((item) => item.id === node.id));
    const names = result.scene.nodes.map((item) => item.name).sort();
    assert.deepEqual(names, ["Block A", "Block B"]);
    for (const piece of result.scene.nodes) {
      const range = localRange(piece.mesh, 1);
      assert.ok(Math.abs(range.min) < 1e-6, "pieces are seated on y=0");
      assert.equal(piece.kind, "lowpoly");
      assert.deepEqual(piece.material, node.material);
    }
    const positioned = result.scene.nodes.map((piece) => Number(piece.position[1].toFixed(4))).sort((a, b) => a - b);
    assert.deepEqual(positioned, [0, 0.5]);
    assert.match(result.note, /2 pieces/);
  });

  it("keeps a group pointing at the pieces", () => {
    const first = addBox();
    const two = applyTool(first.scene, "meshwick_add_lowpoly", { vertices: boxCorners(), faces: FACES, name: "Block 2" });
    assert.equal(two.scene.nodes.length, 2);
    const [left, right] = two.scene.nodes;
    const grouped = applyTool(two.scene, "meshwick_group", { ids: [left.id, right.id], name: "Rubble" });
    assert.ok(grouped.ok !== false, grouped.note);
    const result = applyTool(grouped.scene, "meshwick_cut", { id: left.id, axis: "y" });
    assert.ok(result.ok !== false, result.note);
    const group = result.scene.groups.find((item) => item.id === grouped.scene.groups[0].id);
    assert.ok(group);
    assert.equal(group.nodeIds.length, 3);
    assert.ok(group.nodeIds.every((id) => result.scene.nodes.some((item) => item.id === id)));
  });

  it("throws shards outward and spins them when asked", () => {
    const added = addBox();
    const id = added.scene.nodes[0].id;
    const still = applyTool(added.scene, "meshwick_shatter", { id, pieces: 4 });
    const blown = applyTool(added.scene, "meshwick_shatter", { id, pieces: 4, spread: 0.3, spin: 20, seed: 5 });
    const again = applyTool(added.scene, "meshwick_shatter", { id, pieces: 4, spread: 0.3, spin: 20, seed: 5 });
    assert.ok(still.ok !== false && blown.ok !== false && again.ok !== false);
    assert.equal(still.scene.nodes.length, 4);
    for (let i = 0; i < still.scene.nodes.length; i += 1) {
      const before = still.scene.nodes[i].position;
      const after = blown.scene.nodes[i].position;
      const moved = Math.hypot(after[0] - before[0], after[1] - before[1], after[2] - before[2]);
      assert.ok(moved > 0.05, `shard ${i} should move, moved ${moved}`);
      assert.notDeepEqual(blown.scene.nodes[i].rotation, still.scene.nodes[i].rotation);
      assert.deepEqual(again.scene.nodes[i].position, after);
      assert.deepEqual(again.scene.nodes[i].rotation, blown.scene.nodes[i].rotation);
    }
  });

  it("settles scattered shards onto the ground", () => {
    const added = addBox();
    const id = added.scene.nodes[0].id;
    const result = applyTool(added.scene, "meshwick_shatter", { id, pieces: 5, spread: 0.3, spin: 15, settle: true, seed: 3 });
    assert.ok(result.ok !== false, result.note);
    assert.equal(result.scene.nodes.length, 5);
    const euler = new THREE.Euler();
    const matrix = new THREE.Matrix4();
    const point = new THREE.Vector3();
    for (const piece of result.scene.nodes) {
      euler.set(
        (piece.rotation[0] * Math.PI) / 180,
        (piece.rotation[1] * Math.PI) / 180,
        (piece.rotation[2] * Math.PI) / 180,
        "XYZ",
      );
      matrix.makeRotationFromEuler(euler);
      let lowest = Infinity;
      for (let i = 0; i < piece.mesh.positions.length; i += 3) {
        point
          .set(piece.mesh.positions[i] * piece.scale[0], piece.mesh.positions[i + 1] * piece.scale[1], piece.mesh.positions[i + 2] * piece.scale[2])
          .applyMatrix4(matrix);
        lowest = Math.min(lowest, point.y);
      }
      assert.ok(Math.abs(piece.position[1] + lowest) < 1e-6, "each shard rests on y=0");
      assert.ok(Math.abs(piece.rotation[0]) > 1e-6 || Math.abs(piece.rotation[2]) > 1e-6, "settling tips the shard");
    }
    const again = applyTool(added.scene, "meshwick_shatter", { id, pieces: 5, spread: 0.3, spin: 15, settle: true, seed: 3 });
    assert.deepEqual(
      again.scene.nodes.map((piece) => piece.position),
      result.scene.nodes.map((piece) => piece.position),
    );
  });

  it("refuses a rigged mesh until the rig is dropped", () => {
    const added = applyTool(defaultScene(), "meshwick_add_character", {});
    const node = added.scene.nodes[0];
    assert.equal(added.scene.rigs.length, 1);
    const refused = applyTool(added.scene, "meshwick_shatter", { id: node.id, pieces: 4 });
    assert.equal(refused.ok, false);
    assert.match(refused.note, /rigged/);
    assert.equal(refused.scene.rigs.length, 1);
    const allowed = applyTool(added.scene, "meshwick_shatter", { id: node.id, pieces: 4, dropRig: true });
    assert.ok(allowed.ok !== false, allowed.note);
    assert.equal(allowed.scene.rigs.length, 0);
    assert.equal(allowed.scene.nodes.length, 4);
  });

  it("fractures a preset lowpoly node by materialising its mesh", () => {
    const added = applyTool(defaultScene(), "meshwick_add_lowpoly", { preset: "crystal" });
    const node = added.scene.nodes[0];
    assert.equal(node.mesh, undefined);
    const cut = applyTool(added.scene, "meshwick_cut", { id: node.id, axis: "y" });
    assert.ok(cut.ok !== false, cut.note);
    assert.equal(cut.scene.nodes.length, 2);
    for (const piece of cut.scene.nodes) {
      assert.equal(piece.shape, "custom");
      assert.ok(piece.mesh.indices.length > 0);
    }
  });

  it("reports unknown styles and plain primitives", () => {
    const added = applyTool(defaultScene(), "meshwick_add_primitive", { shape: "box" });
    const primitive = added.scene.nodes[0];
    const noMesh = applyTool(added.scene, "meshwick_cut", { id: primitive.id });
    assert.equal(noMesh.ok, false);
    assert.match(noMesh.note, /lowpoly or character/);

    const box = addBox();
    const unknown = applyTool(box.scene, "meshwick_shatter", { id: box.scene.nodes[0].id, style: "fan" });
    assert.equal(unknown.ok, false);
    assert.match(unknown.note, /unknown shatter style/);
  });
});
