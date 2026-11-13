import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { inflateSync } from "node:zlib";
import { createServer } from "vite";

let server;
let applyTool;
let defaultScene;
let material;

const CUBE = {
  positions: [-0.5, -0.5, -0.5, 0.5, -0.5, -0.5, 0.5, 0.5, -0.5, -0.5, 0.5, -0.5, -0.5, -0.5, 0.5, 0.5, -0.5, 0.5, 0.5, 0.5, 0.5, -0.5, 0.5, 0.5],
  indices: [0, 3, 2, 0, 2, 1, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 3, 7, 6, 3, 6, 2, 0, 4, 7, 0, 7, 3, 1, 2, 6, 1, 6, 5],
};

function node(id, mesh, color = "#d2c1ab") {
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
    material: material({ color }),
    visible: true,
    mesh,
  };
}

function sceneWith(nodes) {
  return { ...defaultScene(), nodes };
}

function decodePng(dataUrl) {
  const bytes = Buffer.from(dataUrl.split(",")[1], "base64");
  assert.equal(bytes.readUInt32BE(0), 0x89504e47, "PNG signature");
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  assert.equal(bytes[24], 8, "8-bit depth");
  assert.equal(bytes[25], 6, "RGBA colour type");
  const idat = [];
  let offset = 8;
  while (offset + 12 <= bytes.length) {
    const length = bytes.readUInt32BE(offset);
    const type = bytes.toString("latin1", offset + 4, offset + 8);
    if (type === "IDAT") idat.push(bytes.subarray(offset + 8, offset + 8 + length));
    offset += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * 4;
  assert.equal(raw.length, (stride + 1) * height);
  const pixels = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    assert.equal(raw[y * (stride + 1)], 0, "unfiltered rows");
    raw.copy(pixels, y * stride, y * (stride + 1) + 1, (y + 1) * (stride + 1));
  }
  return { width, height, pixels };
}

function alphaCoverage(pixels, width, height, x0, y0, w, h) {
  let count = 0;
  for (let y = y0; y < y0 + h; y += 1) {
    for (let x = x0; x < x0 + w; x += 1) {
      if (pixels[(y * width + x) * 4 + 3] > 0) count += 1;
    }
  }
  return count;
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

describe("Meshwick impostor", () => {
  it("bakes an eight-view RGBA sprite sheet", () => {
    const scene = sceneWith([node("crate", CUBE)]);
    const result = applyTool(scene, "meshwick_bake_impostor", { id: "crate", size: 64 });
    assert.notEqual(result.ok, false, result.note);
    assert.equal(result.scene, scene, "baking does not edit the scene");
    const report = JSON.parse(result.note);
    assert.equal(report.views, 8);
    assert.equal(report.viewSize, 64);
    assert.equal(report.width, 256);
    assert.equal(report.height, 128);
    assert.match(report.image, /^data:image\/png;base64,/);
    const decoded = decodePng(report.image);
    assert.equal(decoded.width, 256);
    assert.equal(decoded.height, 128);
    for (let view = 0; view < 8; view += 1) {
      const x = (view % 4) * 64;
      const y = Math.floor(view / 4) * 64;
      assert.ok(alphaCoverage(decoded.pixels, 256, 128, x, y, 64, 64) > 300, `view ${view} has geometry`);
    }
    assert.equal(decoded.pixels[3], 0, "the sheet background is transparent");
    assert.equal(decoded.pixels.length, 256 * 128 * 4);
    assert.ok(report.bytes > 1000);
  });

  it("is deterministic and reacts to elevation", () => {
    const scene = sceneWith([node("crate", CUBE)]);
    const first = JSON.parse(applyTool(scene, "meshwick_bake_impostor", { id: "crate", size: 64, elevation: 10 }).note);
    const again = JSON.parse(applyTool(scene, "meshwick_bake_impostor", { id: "crate", size: 64, elevation: 10 }).note);
    const higher = JSON.parse(applyTool(scene, "meshwick_bake_impostor", { id: "crate", size: 64, elevation: 35 }).note);
    assert.equal(first.image, again.image);
    assert.notEqual(first.image, higher.image);
  });

  it("clamps the view size and stays under the material image limit", () => {
    const scene = sceneWith([node("crate", CUBE)]);
    const big = JSON.parse(applyTool(scene, "meshwick_bake_impostor", { id: "crate", size: 999 }).note);
    assert.equal(big.viewSize, 240);
    assert.equal(big.width, 960);
    assert.equal(big.height, 480);
    assert.ok(big.image.length < 2_800_000, `data URL stays usable (${big.image.length})`);
    const small = JSON.parse(applyTool(scene, "meshwick_bake_impostor", { id: "crate", size: 4 }).note);
    assert.equal(small.viewSize, 64);
  });

  it("uses vertex colours when the mesh has them", () => {
    const red = { ...CUBE, colors: CUBE.positions.map((_, index) => (index % 3 === 0 ? 1 : 0)) };
    const scene = sceneWith([node("red", red)]);
    const report = JSON.parse(applyTool(scene, "meshwick_bake_impostor", { id: "red", size: 64 }).note);
    const decoded = decodePng(report.image);
    let redPixels = 0;
    for (let i = 0; i < decoded.pixels.length; i += 4) {
      if (decoded.pixels[i + 3] > 0 && decoded.pixels[i] > decoded.pixels[i + 1]) redPixels += 1;
    }
    assert.ok(redPixels > 300, `vertex colours tint the render (${redPixels})`);
  });

  it("refuses unknown, non-mesh, and empty ids", () => {
    const light = { ...node("lamp", undefined), kind: "light", mesh: undefined };
    const scene = sceneWith([node("crate", CUBE), light, node("empty", { positions: [], indices: [] })]);
    const missing = applyTool(scene, "meshwick_bake_impostor", { id: "nope" });
    assert.equal(missing.ok, false);
    assert.match(missing.note, /mesh id/);
    const nonMesh = applyTool(scene, "meshwick_bake_impostor", { id: "lamp" });
    assert.equal(nonMesh.ok, false);
    assert.match(nonMesh.note, /mesh id/);
    const empty = applyTool(scene, "meshwick_bake_impostor", { id: "empty" });
    assert.equal(empty.ok, false);
    assert.match(empty.note, /mesh id|with faces/);
  });
});
