import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { createServer } from "vite";

let server;
let sculpt;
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

function extent(positions, axis) {
  let min = Infinity;
  let max = -Infinity;
  for (let i = axis; i < positions.length; i += 3) {
    if (positions[i] < min) min = positions[i];
    if (positions[i] > max) max = positions[i];
  }
  return max - min;
}

function radii(positions) {
  const center = [0, 1, 2].map((axis) => {
    let min = Infinity;
    let max = -Infinity;
    for (let i = axis; i < positions.length; i += 3) {
      if (positions[i] < min) min = positions[i];
      if (positions[i] > max) max = positions[i];
    }
    return (min + max) / 2;
  });
  return Array.from({ length: positions.length / 3 }, (_, v) =>
    Math.hypot(positions[v * 3] - center[0], positions[v * 3 + 1] - center[1], positions[v * 3 + 2] - center[2]),
  );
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
  const [sculptModule, opsModule, typesModule] = await Promise.all([
    load("/src/lib/meshwick/sculpt.ts"),
    load("/src/lib/meshwick/ops.ts"),
    load("/src/lib/meshwick/types.ts"),
  ]);
  sculpt = sculptModule;
  applyTool = opsModule.applyTool;
  defaultScene = typesModule.defaultScene;
});

after(async () => {
  await server?.close();
});

describe("Meshwick sculpt noise and subdivide", () => {
  it("splits every triangle into four and keeps the original vertices in place", () => {
    const source = boxMesh();
    const result = sculpt.sculptMesh(source, { op: "subdivide", levels: 1 });
    assert.ok(result.mesh, result.error);
    assert.equal(result.mesh.indices.length / 3, 48);
    assert.equal(result.mesh.positions.length / 3, 26);
    assert.deepEqual(result.mesh.positions.slice(0, source.positions.length), source.positions);
    for (const index of result.mesh.indices) assert.ok(index < 26);
  });

  it("interpolates vertex colours onto the new midpoints", () => {
    const source = boxMesh();
    source.colors = CORNERS.flatMap(([x, y]) => [x > 0 ? 1 : 0, y > 0 ? 1 : 0, 0.5]);
    const result = sculpt.sculptMesh(source, { op: "subdivide", levels: 1 });
    assert.ok(result.mesh, result.error);
    assert.equal(result.mesh.colors.length, result.mesh.positions.length);
    assert.deepEqual(result.mesh.colors.slice(0, source.colors.length), source.colors);
  });

  it("refuses a subdivide that would blow past the triangle cap", () => {
    const big = { positions: new Array(600 * 3).fill(0), indices: [] };
    for (let i = 0; i < 9000; i += 1) big.indices.push(i % 600);
    const result = sculpt.sculptMesh(big, { op: "subdivide", levels: 1 });
    assert.equal(result.mesh, undefined);
    assert.match(result.error, /cap/);
  });

  it("is deterministic per seed and different across seeds", () => {
    const first = sculpt.sculptMesh(boxMesh(), { op: "crumple", amount: 0.05, seed: 4 });
    const again = sculpt.sculptMesh(boxMesh(), { op: "crumple", amount: 0.05, seed: 4 });
    const other = sculpt.sculptMesh(boxMesh(), { op: "crumple", amount: 0.05, seed: 9 });
    assert.ok(first.mesh && again.mesh && other.mesh);
    assert.deepEqual(first.mesh.positions, again.mesh.positions);
    assert.notDeepEqual(first.mesh.positions, other.mesh.positions);
  });
});

describe("Meshwick sculpt deformers", () => {
  it("smooths without collapsing the volume", () => {
    const source = boxMesh();
    const before = extent(source.positions, 0);
    const result = sculpt.sculptMesh(source, { op: "smooth", iterations: 3 });
    assert.ok(result.mesh, result.error);
    assert.equal(result.mesh.positions.length, source.positions.length);
    assert.notDeepEqual(result.mesh.positions, source.positions);
    const after = extent(result.mesh.positions, 0);
    assert.ok(after > before * 0.8, `volume dropped ${before} -> ${after}`);
  });

  it("inflates along the normals and deflates with a negative amount", () => {
    const source = boxMesh();
    const before = extent(source.positions, 0);
    const up = sculpt.sculptMesh(source, { op: "inflate", amount: 0.05 });
    const down = sculpt.sculptMesh(source, { op: "inflate", amount: -0.05 });
    assert.ok(up.mesh && down.mesh);
    assert.ok(extent(up.mesh.positions, 0) > before + 0.02);
    assert.ok(extent(down.mesh.positions, 0) < before - 0.02);
  });

  it("pins the base while inflating", () => {
    const source = boxMesh();
    const result = sculpt.sculptMesh(source, { op: "inflate", amount: 0.08, pin: "base" });
    assert.ok(result.mesh, result.error);
    const base = Math.min(...source.positions.filter((_, i) => i % 3 === 1));
    const moved = Math.min(...result.mesh.positions.filter((_, i) => i % 3 === 1));
    assert.ok(Math.abs(moved - base) < 1e-6);
  });

  it("bends and twists with the base fixed and the top moving", () => {
    const source = boxMesh();
    const bent = sculpt.sculptMesh(source, { op: "bend", amount: 30 });
    assert.ok(bent.mesh, bent.error);
    assert.ok(Math.abs(bent.mesh.positions[2 * 3] - source.positions[2 * 3]) > 0.05);
    assert.ok(Math.abs(bent.mesh.positions[0] - source.positions[0]) < 1e-6);

    const twisted = sculpt.sculptMesh(source, { op: "twist", amount: 45 });
    assert.ok(twisted.mesh, twisted.error);
    assert.ok(Math.abs(twisted.mesh.positions[2 * 3 + 2] - source.positions[2 * 3 + 2]) > 0.05);
    assert.ok(Math.abs(twisted.mesh.positions[0] - source.positions[0]) < 1e-6);
  });

  it("tapers the top and spherifies the silhouette", () => {
    const source = boxMesh();
    const tapered = sculpt.sculptMesh(source, { op: "taper", amount: -0.5 });
    assert.ok(tapered.mesh, tapered.error);
    const topX = tapered.mesh.positions[2 * 3];
    assert.ok(topX < source.positions[2 * 3]);

    const spread = (list) => Math.max(...list) - Math.min(...list);
    // A symmetric box is already equidistant from its centre, so round a frustum instead.
    const frustum = boxMesh();
    frustum.positions = frustum.positions.map((value, i) => {
      const wide = frustum.positions[i - (i % 3) + 1] > 0.5 && i % 3 !== 1;
      return wide ? value * 2 : value;
    });
    const rounded = sculpt.sculptMesh(frustum, { op: "spherify", amount: 0.8 });
    assert.ok(rounded.mesh, rounded.error);
    assert.ok(spread(radii(rounded.mesh.positions)) < spread(radii(frustum.positions)));
  });

  it("melts the top down and drips from the base", () => {
    const dense = sculpt.sculptMesh(boxMesh(), { op: "subdivide", levels: 2 });
    assert.ok(dense.mesh, dense.error);
    const top = (list) => Math.max(...list.filter((_, i) => i % 3 === 1));
    const bottom = (list) => Math.min(...list.filter((_, i) => i % 3 === 1));
    const melted = sculpt.sculptMesh(dense.mesh, { op: "melt", amount: 0.25 });
    assert.ok(melted.mesh, melted.error);
    assert.ok(top(melted.mesh.positions) < top(dense.mesh.positions) - 0.15, "the crown sags");
    assert.ok(bottom(melted.mesh.positions) < bottom(dense.mesh.positions) - 1e-6, "drips reach below the base");
    assert.equal(melted.mesh.positions.length, dense.mesh.positions.length);
  });

  it("hammers a local dent and leaves the far side alone", () => {
    const dense = sculpt.sculptMesh(boxMesh(), { op: "subdivide", levels: 2 });
    assert.ok(dense.mesh, dense.error);
    const before = dense.mesh.positions;
    const dented = sculpt.sculptMesh(dense.mesh, { op: "hammer", amount: 0.3, at: [0, 1, 0], radius: 0.55 });
    assert.ok(dented.mesh, dented.error);
    const after = dented.mesh.positions;
    let dented0 = 0;
    let far0 = 0;
    for (let v = 0; v < before.length / 3; v += 1) {
      const i = v * 3;
      const distance = Math.hypot(before[i], before[i + 1] - 1, before[i + 2]);
      if (distance < 0.3) dented0 += before[i + 1] - after[i + 1];
      if (before[i + 1] < 0.05) far0 = Math.max(far0, Math.abs(before[i + 1] - after[i + 1]));
    }
    assert.ok(dented0 > 0.05, `the strike dents inward (${dented0.toFixed(3)})`);
    assert.ok(far0 < 1e-6, "the base is untouched");
    assert.equal(after.length, before.length);
  });

  it("resolidifies a melt into a closed shell", () => {
    const dense = sculpt.sculptMesh(boxMesh(), { op: "subdivide", levels: 2 });
    assert.ok(dense.mesh, dense.error);
    const melted = sculpt.sculptMesh(dense.mesh, { op: "melt", amount: 0.25 });
    assert.ok(melted.mesh, melted.error);
    const sealed = sculpt.sculptMesh(dense.mesh, { op: "melt", amount: 0.25, resolidify: true, thickness: 0.03 });
    assert.ok(sealed.mesh, sealed.error);
    assert.equal(sealed.mesh.positions.length, melted.mesh.positions.length * 2, "outer and inner shell copies");
    assert.ok(sealed.mesh.indices.length > melted.mesh.indices.length, "the shell is watertight instead of an open surface");
    assert.equal(sealed.mesh.mask, undefined, "a rebuilt shell cannot keep the old vertex mask");
  });

  it("decimates to a target and keeps the silhouette", () => {
    const dense = sculpt.sculptMesh(boxMesh(), { op: "subdivide", levels: 2 });
    assert.ok(dense.mesh, dense.error);
    dense.mesh.colors = dense.mesh.positions.map((_, i) => (i % 3 === 0 ? 0.5 : 0.25));
    const before = dense.mesh.indices.length / 3;
    const goal = Math.round(before / 2);
    const reduced = sculpt.sculptMesh(dense.mesh, { op: "decimate", target: goal });
    assert.ok(reduced.mesh, reduced.error);
    const after = reduced.mesh.indices.length / 3;
    assert.ok(after <= goal + 6, `${after} tris from ${before}, target ${goal}`);
    assert.ok(after >= 12);
    assert.equal(reduced.mesh.colors.length, reduced.mesh.positions.length);
    for (const index of reduced.mesh.indices) assert.ok(index < reduced.mesh.positions.length / 3);
    assert.ok(Math.abs(extent(reduced.mesh.positions, 0) - extent(dense.mesh.positions, 0)) < 0.25, "width survives");
    assert.ok(Math.abs(extent(reduced.mesh.positions, 1) - extent(dense.mesh.positions, 1)) < 0.25, "height survives");
  });

  it("solidifies into a closed shell with rims on open edges", () => {
    const quad = {
      positions: [-0.5, 0, -0.5, 0.5, 0, -0.5, 0.5, 0, 0.5, -0.5, 0, 0.5],
      indices: [0, 2, 1, 0, 3, 2],
      colors: [1, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 0],
    };
    const shell = sculpt.sculptMesh(quad, { op: "solidify", amount: 0.04 });
    assert.ok(shell.mesh, shell.error);
    assert.equal(shell.mesh.positions.length / 3, 8, "outer and inner copies");
    assert.equal(shell.mesh.indices.length / 3, 12, "2 front + 2 back + four rim quads");
    assert.equal(shell.mesh.colors.length, shell.mesh.positions.length);
    const height = extent(shell.mesh.positions, 1);
    assert.ok(Math.abs(height - 0.04) < 1e-6, `shell thickness ${height}`);

    const closed = sculpt.sculptMesh(boxMesh(), { op: "solidify", amount: 0.04 });
    assert.ok(closed.mesh, closed.error);
    assert.equal(closed.mesh.indices.length / 3, 24, "a closed box needs no rim");
    assert.ok(extent(closed.mesh.positions, 0) > extent(boxMesh().positions, 0));
  });

  it("flattens towards a plane along the chosen axis", () => {
    const source = boxMesh();
    const before = extent(source.positions, 1);
    const squashed = sculpt.sculptMesh(source, { op: "flatten", amount: 1, axis: "y" });
    assert.ok(squashed.mesh, squashed.error);
    assert.ok(extent(squashed.mesh.positions, 1) < 1e-6, "fully flat");
    assert.ok(Math.abs(extent(squashed.mesh.positions, 0) - extent(source.positions, 0)) < 1e-6, "width untouched");
    const half = sculpt.sculptMesh(source, { op: "flatten", amount: 0.5, axis: "y" });
    assert.ok(half.mesh, half.error);
    assert.ok(Math.abs(extent(half.mesh.positions, 1) - before * 0.5) < 1e-6, "half height");
  });

  it("refuses to decimate a mesh already at the target", () => {
    const result = sculpt.sculptMesh(boxMesh(), { op: "decimate", target: 12 });
    assert.equal(result.mesh, undefined);
    assert.match(result.error, /already/);
  });
});

describe("Meshwick sculpt scene integration", () => {
  function addCharacter() {
    const added = applyTool(defaultScene(), "meshwick_add_character", { preset: "soldier" });
    assert.ok(added.ok !== false, added.note);
    const node = added.scene.nodes[0];
    const rig = added.scene.rigs.find((item) => item.nodeId === node.id);
    assert.ok(rig && rig.weightOverrides.length > 0);
    return { scene: added.scene, node, rig };
  }

  it("reshapes a rigged character and keeps its painted weights", () => {
    const { scene, node, rig } = addCharacter();
    const result = applyTool(scene, "meshwick_sculpt", { id: node.id, op: "smooth", iterations: 2 });
    assert.ok(result.ok !== false, result.note);
    const next = result.scene.nodes.find((item) => item.id === node.id);
    assert.equal(next.mesh.indices.length, node.mesh.indices.length);
    assert.notDeepEqual(next.mesh.positions, node.mesh.positions);
    const nextRig = result.scene.rigs.find((item) => item.id === rig.id);
    assert.equal(nextRig.weightOverrides.length, rig.weightOverrides.length);
    assert.match(result.note, /smooth/);
  });

  it("subdivides a character, keeps its colours, and resets painted weights", () => {
    const { scene, node, rig } = addCharacter();
    const result = applyTool(scene, "meshwick_sculpt", { id: node.id, op: "subdivide", levels: 1 });
    assert.ok(result.ok !== false, result.note);
    const next = result.scene.nodes.find((item) => item.id === node.id);
    assert.equal(next.mesh.indices.length, node.mesh.indices.length * 4);
    assert.equal(next.mesh.colors.length, next.mesh.positions.length);
    const nextRig = result.scene.rigs.find((item) => item.id === rig.id);
    assert.ok(nextRig, "the rig survives subdivision");
    assert.equal(nextRig.weightOverrides, undefined);
    assert.match(result.note, /painted weights reset/);
  });

  it("decimates a character and resets painted weights", () => {
    const { scene, node, rig } = addCharacter();
    const before = node.mesh.indices.length / 3;
    const result = applyTool(scene, "meshwick_sculpt", { id: node.id, op: "decimate", ratio: 0.5 });
    assert.ok(result.ok !== false, result.note);
    const next = result.scene.nodes.find((item) => item.id === node.id);
    assert.ok(next.mesh.indices.length / 3 < before, "triangles drop");
    assert.equal(next.mesh.colors.length, next.mesh.positions.length);
    const nextRig = result.scene.rigs.find((item) => item.id === rig.id);
    assert.ok(nextRig, "the rig survives decimation");
    assert.equal(nextRig.weightOverrides, undefined);
    assert.match(result.note, /painted weights reset/);
  });

  it("sprays shard nodes from a hammer strike", () => {
    const added = applyTool(defaultScene(), "meshwick_add_lowpoly", { preset: "boulder" });
    assert.ok(added.ok !== false, added.note);
    const node = added.scene.nodes[0];
    const result = applyTool(added.scene, "meshwick_sculpt", {
      id: node.id,
      op: "hammer",
      amount: 0.2,
      radius: 0.3,
      spray: 6,
      seed: 12,
    });
    assert.ok(result.ok !== false, result.note);
    assert.equal(result.scene.nodes.length, added.scene.nodes.length + 6);
    const shards = result.scene.nodes.filter((item) => item.name.includes("shard"));
    assert.equal(shards.length, 6);
    for (const shard of shards) {
      assert.equal(shard.mesh.indices.length, 12, "each shard is a tetrahedron");
      assert.equal(shard.material.color, node.material.color, "debris keeps the source material");
    }
    assert.match(result.note, /6 shards sprayed/);
  });

  it("rejects primitives, unknown nodes, and unknown ops", () => {
    const added = applyTool(defaultScene(), "meshwick_add_primitive", { shape: "box" });
    const node = added.scene.nodes[0];
    const noMesh = applyTool(added.scene, "meshwick_sculpt", { id: node.id, op: "smooth" });
    assert.equal(noMesh.ok, false);
    assert.match(noMesh.note, /lowpoly or character/);

    const missing = applyTool(added.scene, "meshwick_sculpt", { id: "nope", op: "smooth" });
    assert.equal(missing.ok, false);
    assert.match(missing.note, /not found/);

    const character = applyTool(defaultScene(), "meshwick_add_character", {});
    const target = character.scene.nodes[0];
    const unknown = applyTool(character.scene, "meshwick_sculpt", { id: target.id, op: "polish" });
    assert.equal(unknown.ok, false);
    assert.match(unknown.note, /unknown sculpt op/);
  });

  it("leaves the scene untouched when a sculpt would exceed a cap", () => {
    const character = applyTool(defaultScene(), "meshwick_add_character", {});
    const target = character.scene.nodes[0];
    const twice = applyTool(character.scene, "meshwick_sculpt", { id: target.id, op: "subdivide", levels: 2 });
    assert.equal(twice.ok, false);
    assert.match(twice.note, /cap/);
    assert.equal(twice.scene.nodes[0].mesh.indices.length, target.mesh.indices.length);
  });
});
