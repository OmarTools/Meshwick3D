import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import zlib from "node:zlib";
import { createServer } from "vite";

let server;
let pngModule;
let imageMesh;
let opsModule;
let typesModule;

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  return Buffer.concat([length, Buffer.from(type, "ascii"), data, Buffer.alloc(4)]);
}

/** Encode 8-bit RGBA pixels as a non-interlaced PNG for the decoder tests. */
function encodePng(width, height, pixelAt) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0;
    for (let x = 0; x < width; x += 1) {
      const [r, g, b, a] = pixelAt(x, y);
      const o = y * (stride + 1) + 1 + x * 4;
      raw[o] = r;
      raw[o + 1] = g;
      raw[o + 2] = b;
      raw[o + 3] = a;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function asDataUrl(buffer) {
  return `data:image/png;base64,${buffer.toString("base64")}`;
}

function plate(width, height, pixelAt) {
  return asDataUrl(encodePng(width, height, pixelAt));
}

function gradientPlate(size = 24) {
  return plate(size, size, (x) => {
    const value = Math.round((x / (size - 1)) * 255);
    return [value, value, value, 255];
  });
}

function halfPlate(size = 24) {
  return plate(size, size, (x) => (x < size / 2 ? [240, 60, 60, 255] : [0, 0, 0, 0]));
}

function frontHeights(mesh) {
  const heights = [];
  for (let i = 0; i < mesh.positions.length; i += 3) {
    const y = mesh.positions[i + 1];
    if (y > 1e-6) heights.push(y);
  }
  return heights;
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
  const [png, mesh, ops, types] = await Promise.all([
    load("/src/lib/kiln/png.ts"),
    load("/src/lib/kiln/image-mesh.ts"),
    load("/src/lib/kiln/ops.ts"),
    load("/src/lib/kiln/types.ts"),
  ]);
  pngModule = png;
  imageMesh = mesh;
  opsModule = ops;
  typesModule = types;
});

after(async () => {
  await server?.close();
});

describe("Kiln PNG decoding", () => {
  it("decodes an RGBA PNG into pixels", () => {
    const dataUrl = plate(3, 2, (x, y) => [x * 40, y * 80, 200, x === 0 && y === 0 ? 0 : 255]);
    const image = pngModule.decodePngData(dataUrl);
    assert.equal(image.width, 3);
    assert.equal(image.height, 2);
    assert.equal(image.data.length, 3 * 2 * 4);
    assert.deepEqual([image.data[0], image.data[1], image.data[2], image.data[3]], [0, 0, 200, 0]);
    const tail = (1 * 3 + 2) * 4;
    assert.deepEqual([image.data[tail], image.data[tail + 1], image.data[tail + 2], image.data[tail + 3]], [80, 80, 200, 255]);
  });

  it("rejects bytes that are not a PNG", () => {
    assert.throws(() => pngModule.decodePngData(asDataUrl(Buffer.from("hello"))), /not a PNG|decode/i);
  });
});

describe("Kiln image to mesh", () => {
  it("builds a capped, coloured relief mesh", () => {
    const result = imageMesh.imageToMesh(gradientPlate(), { mode: "relief", size: 1.5, thickness: 0.4 });
    assert.equal(result.ok, true, result.note);
    const { mesh, tris } = result.result;
    assert.ok(tris > 100, "relief has geometry");
    assert.ok(tris <= 8000, "triangles stay under the cap");
    assert.ok(mesh.positions.length / 3 <= 6000, "vertices stay under the cap");
    assert.equal(mesh.indices.length / 3, tris);
    assert.equal(mesh.colors.length, mesh.positions.length);
    const heights = frontHeights(mesh);
    assert.ok(Math.max(...heights) > 0.3, "bright pixels rise");
    assert.ok(Math.min(...heights) < 0.15, "dark pixels stay low");
    const reds = mesh.colors.filter((_, index) => index % 3 === 0);
    assert.ok(reds.some((value) => value > 0.8), "vertex colours follow the image");
  });

  it("keeps flat meshes at a uniform height", () => {
    const result = imageMesh.imageToMesh(gradientPlate(), { mode: "flat", thickness: 0.3 });
    assert.equal(result.ok, true, result.note);
    const heights = frontHeights(result.result.mesh);
    assert.ok(heights.length > 0);
    for (const height of heights) assert.ok(Math.abs(height - 0.3) < 1e-6, "flat height matches thickness");
    const lowest = Math.min(...result.result.mesh.positions.filter((_, index) => index % 3 === 1));
    assert.equal(lowest, 0, "the base sits on the ground");
  });

  it("cuts away transparent pixels and crops the border", () => {
    const result = imageMesh.imageToMesh(halfPlate(), { mode: "flat", size: 2, resolution: 24 });
    assert.equal(result.ok, true, result.note);
    const xs = result.result.mesh.positions.filter((_, index) => index % 3 === 0);
    assert.ok(Math.min(...xs) <= -0.49 && Math.max(...xs) <= 0.51, "cropped half fills its own width");
    assert.ok(result.result.width < 1.2, "transparent margin is cropped");
    assert.ok(result.result.cells < 400, "only the opaque half is meshed");
  });

  it("inflates the balloon towards its centre", () => {
    const result = imageMesh.imageToMesh(gradientPlate(), { mode: "balloon", thickness: 0.5 });
    assert.equal(result.ok, true, result.note);
    const heights = frontHeights(result.result.mesh);
    const peak = Math.max(...heights);
    const floor = Math.min(...heights);
    assert.ok(peak > 0.45, "centre reaches full thickness");
    assert.ok(floor < 0.15, `edges stay shallow (floor ${floor.toFixed(3)})`);
  });

  it("stacks voxels into luminance layers", () => {
    const result = imageMesh.imageToMesh(gradientPlate(), { mode: "voxel-stack", thickness: 0.6, size: 1 });
    assert.equal(result.ok, true, result.note);
    const levels = new Set(frontHeights(result.result.mesh).map((value) => value.toFixed(3)));
    assert.ok(levels.size >= 2, "gradient produces stepped layers");
    assert.ok(result.result.tris <= 8000);
  });

  it("erodes the silhouette on request", () => {
    const plain = imageMesh.imageToMesh(gradientPlate(), { mode: "flat", erosion: 0 });
    const eroded = imageMesh.imageToMesh(gradientPlate(), { mode: "flat", erosion: 3 });
    assert.equal(plain.ok, true);
    assert.equal(eroded.ok, true);
    assert.ok(eroded.result.cells < plain.result.cells, "erosion removes a pixel ring per pass");
  });

  it("reports images with no opaque pixels", () => {
    const empty = plate(8, 8, () => [0, 0, 0, 0]);
    const result = imageMesh.imageToMesh(empty, { mode: "relief" });
    assert.equal(result.ok, false);
    assert.match(result.note, /opaque|decode/i);
  });

  it("adds a PNG node to the scene", () => {
    const scene = typesModule.defaultScene();
    const result = opsModule.applyTool(scene, "kiln_png_3d", {
      image: gradientPlate(),
      mode: "voxel",
      name: "Sign",
      size: 1.2,
      thickness: 0.2,
    });
    assert.notEqual(result.ok, false, result.note);
    assert.equal(result.scene.nodes.length, scene.nodes.length + 1);
    const node = result.scene.nodes[result.scene.nodes.length - 1];
    assert.equal(node.kind, "lowpoly");
    assert.equal(node.shape, "custom");
    assert.equal(node.name, "Sign");
    assert.ok(node.mesh && node.mesh.indices.length > 0);
    assert.match(result.note, /tris/);
  });

  it("rejects a call without an image", () => {
    const scene = typesModule.defaultScene();
    const result = opsModule.applyTool(scene, "kiln_png_3d", { mode: "relief" });
    assert.equal(result.ok, false);
    assert.match(result.note, /PNG data URL/);
  });
});
