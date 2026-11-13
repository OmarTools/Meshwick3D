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

function sphereMesh(stacks = 10, slices = 16, radius = 1) {
  const positions = [0, radius, 0];
  const rings = [];
  for (let stack = 1; stack < stacks; stack += 1) {
    const phi = (stack / stacks) * Math.PI;
    const y = Math.cos(phi) * radius;
    const ringRadius = Math.sin(phi) * radius;
    const start = positions.length / 3;
    rings.push(start);
    for (let slice = 0; slice < slices; slice += 1) {
      const theta = (slice / slices) * Math.PI * 2;
      positions.push(Math.cos(theta) * ringRadius, y, Math.sin(theta) * ringRadius);
    }
  }
  const bottom = positions.length / 3;
  positions.push(0, -radius, 0);
  const indices = [];
  const first = rings[0];
  for (let slice = 0; slice < slices; slice += 1) {
    indices.push(0, first + slice, first + ((slice + 1) % slices));
  }
  for (let ring = 0; ring + 1 < rings.length; ring += 1) {
    const lower = rings[ring];
    const upper = rings[ring + 1];
    for (let slice = 0; slice < slices; slice += 1) {
      const next = (slice + 1) % slices;
      indices.push(lower + slice, upper + slice, upper + next);
      indices.push(lower + slice, upper + next, lower + next);
    }
  }
  const last = rings[rings.length - 1];
  for (let slice = 0; slice < slices; slice += 1) {
    indices.push(bottom, last + ((slice + 1) % slices), last + slice);
  }
  return { positions, indices };
}

function coneMesh(slices = 16) {
  const positions = [0, 2, 0, 0, 0, 0];
  for (let slice = 0; slice < slices; slice += 1) {
    const theta = (slice / slices) * Math.PI * 2;
    positions.push(Math.cos(theta), 0, Math.sin(theta));
  }
  const indices = [];
  for (let slice = 0; slice < slices; slice += 1) {
    const next = (slice + 1) % slices;
    indices.push(0, 2 + slice, 2 + next);
    indices.push(1, 2 + next, 2 + slice);
  }
  return { positions, indices };
}

function node(id, mesh, position = [0, 0, 0], rotation = [0, 0, 0]) {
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
    material: material({ color: "#888888" }),
    visible: true,
    mesh,
  };
}

function sceneWith(nodes) {
  return { ...defaultScene(), nodes };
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

describe("Meshwick silhouette", () => {
  it("measures a cube as a flat-sided primitive from three angles", () => {
    const scene = sceneWith([node("cube", CUBE)]);
    const result = applyTool(scene, "meshwick_silhouette", { id: "cube" });
    assert.notEqual(result.ok, false, result.note);
    const report = JSON.parse(result.note);
    assert.equal(report.vertices, 8);
    assert.equal(report.angles.length, 3);
    const widths = report.angles.map((angle) => angle.width);
    assert.ok(Math.abs(widths[0] - 1) < 1e-4, `front width ${widths[0]}`);
    assert.ok(Math.abs(widths[1] - Math.SQRT2) < 1e-4, `45 degree width ${widths[1]}`);
    assert.ok(Math.abs(widths[2] - 1) < 1e-4, `side width ${widths[2]}`);
    for (const angle of report.angles) {
      assert.ok(angle.fill > 0.99);
      assert.ok(report.flags.some((flag) => flag.kind === "flat-sided" && flag.angle === angle.angle));
    }
    assert.ok(report.primitiveScore > 0.9);
    assert.match(report.verdict, /flat-sided box/);
    assert.equal(result.scene, scene, "analysis never edits the scene");
  });

  it("recognises a sphere as round", () => {
    const scene = sceneWith([node("ball", sphereMesh())]);
    const report = JSON.parse(applyTool(scene, "meshwick_silhouette", { id: "ball" }).note);
    assert.ok(report.flags.some((flag) => flag.kind === "round"), JSON.stringify(report.flags));
    assert.ok(report.primitiveScore >= 0.6, `score ${report.primitiveScore}`);
    assert.notEqual(report.verdict, "silhouette has a distinct profile");
  });

  it("recognises a cone as tapered", () => {
    const scene = sceneWith([node("cone", coneMesh())]);
    const report = JSON.parse(applyTool(scene, "meshwick_silhouette", { id: "cone" }).note);
    assert.ok(report.flags.some((flag) => flag.kind === "tapered"), JSON.stringify(report.flags));
    assert.ok(report.primitiveScore > 0.85);
  });

  it("uses world transforms and respects the bin count", () => {
    const turned = sceneWith([node("cube", CUBE, [0, 0, 0], [0, 45, 0])]);
    const report = JSON.parse(applyTool(turned, "meshwick_silhouette", { id: "cube", bins: 32 }).note);
    assert.equal(report.angles[0].bins.length, 32);
    assert.ok(Math.abs(report.angles[0].width - Math.SQRT2) < 1e-4, `rotated front width ${report.angles[0].width}`);
    assert.ok(Math.abs(report.angles[1].width - 1) < 1e-4, `a 45 degree rotated cube is face-on at 45 (${report.angles[1].width})`);
    assert.ok(Math.abs(report.angles[2].width - Math.SQRT2) < 1e-4, "the side view catches the diagonal");
  });

  it("refuses unknown, non-mesh, and flat ids", () => {
    const flat = { positions: [-1, 0, -1, 1, 0, -1, 1, 0, 1], indices: [0, 1, 2] };
    const light = { ...node("lamp", undefined), kind: "light", mesh: undefined };
    const scene = sceneWith([node("flat", flat), light]);
    const missing = applyTool(scene, "meshwick_silhouette", { id: "nope" });
    assert.equal(missing.ok, false);
    assert.match(missing.note, /mesh id/);
    const nonMesh = applyTool(scene, "meshwick_silhouette", { id: "lamp" });
    assert.equal(nonMesh.ok, false);
    assert.match(nonMesh.note, /mesh id/);
    const flatResult = applyTool(scene, "meshwick_silhouette", { id: "flat" });
    assert.equal(flatResult.ok, false);
    assert.match(flatResult.note, /height relief/);
  });
});
