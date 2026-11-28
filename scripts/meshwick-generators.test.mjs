import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { createServer } from "vite";

let server;
let generators;
let applyTool;
let defaultScene;

function axisExtent(positions, axis) {
  let min = Infinity;
  let max = -Infinity;
  for (let i = axis; i < positions.length; i += 3) {
    min = Math.min(min, positions[i]);
    max = Math.max(max, positions[i]);
  }
  return [min, max];
}

function radialRange(positions) {
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    const radius = Math.hypot(positions[i], positions[i + 2]);
    if (radius < 1e-6) continue;
    min = Math.min(min, radius);
    max = Math.max(max, radius);
  }
  return [min, max];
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
  const [generatorModule, opsModule, typesModule] = await Promise.all([
    load("/src/lib/meshwick/generators.ts"),
    load("/src/lib/meshwick/ops.ts"),
    load("/src/lib/meshwick/types.ts"),
  ]);
  generators = generatorModule;
  applyTool = opsModule.applyTool;
  defaultScene = typesModule.defaultScene;
});

after(async () => {
  await server?.close();
});

describe("Meshwick gear generator", () => {
  it("builds a bored spur gear seated on the ground", () => {
    const result = generators.gearMesh({ style: "spur", teeth: 16, radius: 0.4, thickness: 0.12, bore: 0.25 });
    assert.ok(result.mesh, result.error);
    const { positions, indices } = result.mesh;
    assert.ok(indices.length / 3 > 100);
    assert.ok(positions.length / 3 <= 6000 && indices.length / 3 <= 8000);
    const [low, high] = axisExtent(positions, 1);
    assert.ok(Math.abs(low) < 1e-6 && Math.abs(high - 0.12) < 1e-6, "thickness sits from y=0");
    const [inner, outer] = radialRange(positions);
    assert.ok(Math.abs(outer - 0.4) < 0.01, `outer teeth reach the radius (${outer})`);
    assert.ok(Math.abs(inner - 0.1) < 0.01, `bore is 0.25 of the radius (${inner})`);
    for (const index of indices) assert.ok(index < positions.length / 3);
  });

  it("builds a watertight shell with every edge shared by two faces", () => {
    const result = generators.gearMesh({ style: "spur", teeth: 12, radius: 0.4, thickness: 0.1, bore: 0.3 });
    assert.ok(result.mesh, result.error);
    const { indices } = result.mesh;
    const edges = new Map();
    for (let t = 0; t + 2 < indices.length; t += 3) {
      for (let e = 0; e < 3; e += 1) {
        const a = indices[t + e];
        const b = indices[t + ((e + 1) % 3)];
        const key = a < b ? `${a}:${b}` : `${b}:${a}`;
        edges.set(key, (edges.get(key) ?? 0) + 1);
      }
    }
    const open = [...edges.values()].filter((uses) => uses !== 2);
    assert.equal(open.length, 0, `${open.length} edges are not shared by exactly two faces`);
  });

  it("cuts deeper roots for bevel gears", () => {
    const spur = generators.gearMesh({ style: "spur", radius: 0.4, bore: 0 });
    const bevel = generators.gearMesh({ style: "bevel", radius: 0.4, bore: 0 });
    assert.ok(spur.mesh && bevel.mesh);
    const [spurInner] = radialRange(spur.mesh.positions);
    const [bevelInner] = radialRange(bevel.mesh.positions);
    assert.ok(bevelInner < spurInner, `bevel root ${bevelInner} under spur ${spurInner}`);
  });

  it("builds a chain as a closed loop of interlocking links", () => {
    const result = generators.gearMesh({ style: "chain", teeth: 14, radius: 0.4, thickness: 0.1 });
    assert.ok(result.mesh, result.error);
    const { positions, indices } = result.mesh;
    // 14 links x 10 steps x 6 sides ring vertices, and 2 triangles per quad.
    assert.equal(positions.length / 3, 14 * 10 * 6);
    assert.equal(indices.length / 3, 14 * 10 * 6 * 2);
    for (const index of indices) assert.ok(index < positions.length / 3);
    const wire = 0.1 * 0.3;
    const pitch = (2 * Math.PI * 0.4) / 14;
    const halfWidth = Math.max(wire * 2.2, pitch * 0.3);
    let maxRadius = 0;
    for (let i = 0; i < positions.length; i += 3) {
      maxRadius = Math.max(maxRadius, Math.hypot(positions[i], positions[i + 2]));
    }
    // Seated on the floor, wrapped around the requested loop radius.
    const [lowY, highY] = axisExtent(positions, 1);
    assert.ok(Math.abs(lowY) < 1e-6, `chain sits on the floor (${lowY})`);
    assert.ok(highY > halfWidth, `links stand upright (${highY})`);
    assert.ok(Math.abs(maxRadius - (0.4 + halfWidth + wire)) < 0.01, `loop radius ${maxRadius}`);
  });

  it("keeps the chain loop under the triangle cap at the link cap", () => {
    const result = generators.gearMesh({ style: "chain", teeth: 48, radius: 2, thickness: 0.6 });
    assert.ok(result.mesh, result.error);
    assert.ok(result.mesh.indices.length / 3 <= 8000);
  });

  it("adds a chain loop as a chain node", () => {
    const chain = applyTool(defaultScene(), "meshwick_gear", { style: "chain", teeth: 12, radius: 0.35 });
    assert.notEqual(chain.ok, false, chain.note);
    const node = chain.scene.nodes.at(-1);
    assert.equal(node.name, "Chain");
    assert.equal(node.kind, "lowpoly");
    assert.ok(node.mesh && node.mesh.indices.length > 0);
    assert.match(chain.note, /chain loop/);
  });

  it("builds a rack as a bar with teeth along the top", () => {
    const result = generators.gearMesh({ style: "rack", teeth: 10, radius: 0.3, thickness: 0.1, bore: 0 });
    assert.ok(result.mesh, result.error);
    const [minX, maxX] = axisExtent(result.mesh.positions, 0);
    const [lowY, highY] = axisExtent(result.mesh.positions, 1);
    const pitch = (2 * Math.PI * 0.3) / 10;
    assert.ok(Math.abs(maxX - minX - pitch * 10) < 0.01, "bar length is one pitch per tooth");
    assert.ok(lowY >= -1e-6 && highY > 0.3 * 0.5 + 0.05, "teeth stand above the base bar");
  });

  it("clamps tooth counts and bore fractions", () => {
    const tiny = generators.gearMesh({ teeth: 2, bore: 4 });
    assert.ok(tiny.mesh);
    assert.ok(tiny.mesh.indices.length / 3 > 24);
    const [inner] = radialRange(tiny.mesh.positions);
    assert.ok(inner > 0.1, "bore stays inside the body");
  });
});

describe("Meshwick rope generator", () => {
  it("sweeps a sagging tube between the endpoints", () => {
    const result = generators.ropeMesh({ from: [-0.5, 0.8, 0], to: [0.5, 0.8, 0], radius: 0.04, sag: 0.3, segments: 12, sides: 6 });
    assert.ok(result.mesh, result.error);
    const { positions, indices } = result.mesh;
    assert.equal(indices.length / 3, 12 * 6 * 2 + 12);
    const [lowY, highY] = axisExtent(positions, 1);
    assert.ok(highY < 0.85 && highY > 0.75, "tube tops sit near the endpoints");
    assert.ok(lowY < 0.55, `the middle sags (${lowY})`);
    const [minX, maxX] = axisExtent(positions, 0);
    assert.ok(minX < -0.52 && maxX > 0.52, `caps extend past the anchors by the radius (${minX}..${maxX})`);
  });

  it("twists deterministically and refuses coincident ends", () => {
    const base = { from: [0, 1, 0], to: [1, 1, 0], radius: 0.05 };
    const straight = generators.ropeMesh({ ...base, twist: 0 });
    const twisted = generators.ropeMesh({ ...base, twist: 180 });
    const again = generators.ropeMesh({ ...base, twist: 180 });
    assert.ok(straight.mesh && twisted.mesh && again.mesh);
    assert.notDeepEqual(straight.mesh.positions, twisted.mesh.positions);
    assert.deepEqual(twisted.mesh.positions, again.mesh.positions);
    const empty = generators.ropeMesh({ from: [0, 0, 0], to: [0, 0, 0] });
    assert.equal(empty.mesh, undefined);
    assert.match(empty.error, /same place/);
  });

  it("adds both generators to the scene", () => {
    const gear = applyTool(defaultScene(), "meshwick_gear", { style: "spur", teeth: 12, radius: 0.3 });
    assert.notEqual(gear.ok, false, gear.note);
    const gearNode = gear.scene.nodes.at(-1);
    assert.equal(gearNode.kind, "lowpoly");
    assert.equal(gearNode.shape, "custom");
    assert.ok(gearNode.mesh && gearNode.mesh.indices.length > 0);
    assert.match(gear.note, /gear/);

    const rope = applyTool(gear.scene, "meshwick_rope", { from: [-1, 1, 0], to: [1, 1, 0], sag: 0.2 });
    assert.notEqual(rope.ok, false, rope.note);
    const ropeNode = rope.scene.nodes.at(-1);
    assert.equal(ropeNode.shape, "custom");
    assert.match(rope.note, /rope/);
    assert.equal(rope.scene.nodes.length, 2);
  });
});
