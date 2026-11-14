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
let imageOps;
let presetModule;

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

function solidPlate(size = 16, color = [200, 120, 80, 255]) {
  return plate(size, size, () => color);
}

function halfPlate(size = 24) {
  return plate(size, size, (x) => (x < size / 2 ? [240, 60, 60, 255] : [0, 0, 0, 0]));
}

/** Opaque red on the left, bright but fully transparent on the right. */
function cutoutPlate(size = 24) {
  return plate(size, size, (x) => (x < size / 2 ? [240, 60, 60, 255] : [240, 240, 240, 0]));
}

function diagonalPlate(size = 32) {
  return plate(size, size, (x, y) => (x >= y ? [200, 80, 40, 255] : [0, 0, 0, 0]));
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
  const [png, mesh, ops, types, edits, presets] = await Promise.all([
    load("/src/lib/meshwick/png.ts"),
    load("/src/lib/meshwick/image-mesh.ts"),
    load("/src/lib/meshwick/ops.ts"),
    load("/src/lib/meshwick/types.ts"),
    load("/src/lib/meshwick/image-ops.ts"),
    load("/src/lib/meshwick/image-presets.ts"),
  ]);
  pngModule = png;
  imageMesh = mesh;
  opsModule = ops;
  typesModule = types;
  imageOps = edits;
  presetModule = presets;
});

after(async () => {
  await server?.close();
});

describe("Meshwick PNG decoding", () => {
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

describe("Meshwick image to mesh", () => {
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
    const soft = imageMesh.imageToMesh(gradientPlate(), { mode: "balloon", thickness: 0.5, inflate: 0.6 });
    const sharp = imageMesh.imageToMesh(gradientPlate(), { mode: "balloon", thickness: 0.5, inflate: 3 });
    assert.equal(soft.ok, true, soft.note);
    assert.equal(sharp.ok, true, sharp.note);
    const total = (mesh) => frontHeights(mesh).reduce((sum, value) => sum + value, 0);
    assert.ok(total(sharp.result.mesh) < total(soft.result.mesh), "a higher exponent pulls the peak inward");
  });

  it("adds balloon seam crinkles without breaking the mesh budget", () => {
    const plain = imageMesh.imageToMesh(gradientPlate(), { mode: "balloon", thickness: 0.5, resolution: 40 });
    const seamed = imageMesh.imageToMesh(gradientPlate(), { mode: "balloon", thickness: 0.5, resolution: 40, seam: 1 });
    assert.equal(plain.ok, true, plain.note);
    assert.equal(seamed.ok, true, seamed.note);
    const plainHeights = frontHeights(plain.result.mesh);
    const seamedHeights = frontHeights(seamed.result.mesh);
    let maxDelta = 0;
    for (let index = 0; index < plainHeights.length; index += 1) {
      maxDelta = Math.max(maxDelta, Math.abs(seamedHeights[index] - plainHeights[index]));
    }
    assert.ok(maxDelta > 0.01, `seam raises a crinkle ring (max delta ${maxDelta.toFixed(3)})`);
    const total = (heights) => heights.reduce((sum, value) => sum + value, 0);
    assert.ok(total(seamedHeights) > total(plainHeights), "the seam adds material");
    assert.ok(seamed.result.tris <= 8000, "triangles stay under the cap");
    assert.ok(seamed.result.mesh.positions.length / 3 <= 6000, "vertices stay under the cap");
  });

  it("welds a raised membrane rim around the balloon silhouette", () => {
    const plain = imageMesh.imageToMesh(gradientPlate(), { mode: "balloon", thickness: 0.5 });
    const welded = imageMesh.imageToMesh(gradientPlate(), { mode: "balloon", thickness: 0.5, weld: 1 });
    assert.equal(welded.ok, true, welded.note);
    const floor = Math.min(...frontHeights(welded.result.mesh));
    assert.ok(floor > 0.2, `the edge is welded above the base (floor ${floor.toFixed(3)})`);
    assert.ok(floor > Math.min(...frontHeights(plain.result.mesh)), "the plain balloon still tapers to the base");
  });

  it("builds every bundled image preset", () => {
    assert.equal(presetModule.IMAGE_PRESET_SPECS.length, 5);
    for (const preset of presetModule.IMAGE_PRESET_SPECS) {
      assert.match(preset.image, /^data:image\/png;base64,/);
      const result = imageMesh.imageToMesh(preset.image, {
        mode: preset.mode,
        thickness: preset.thickness,
        resolution: preset.resolution,
        bevel: preset.bevel,
        inflate: preset.inflate,
        seam: preset.seam,
        weld: preset.weld,
        palette: preset.palette,
      });
      assert.equal(result.ok, true, `${preset.id}: ${result.note}`);
      assert.ok(result.result.tris > 40, `${preset.id} has geometry`);
      assert.ok(result.result.tris <= 8000, `${preset.id} stays under the triangle cap`);
      assert.ok(result.result.mesh.positions.length / 3 <= 6000, `${preset.id} stays under the vertex cap`);
      const colours = new Set(result.result.mesh.colors.map((value) => value.toFixed(3)));
      assert.ok(colours.size >= 3, `${preset.id} keeps its palette`);
    }
  });

  it("smooths a luminance relief without changing its footprint", () => {
    const crisp = imageMesh.imageToMesh(gradientPlate(), { mode: "smooth", thickness: 0.4, smoothingSteps: 0 });
    const relaxed = imageMesh.imageToMesh(gradientPlate(), { mode: "smooth", thickness: 0.4, smoothingSteps: 6 });
    assert.equal(crisp.ok, true, crisp.note);
    assert.equal(relaxed.ok, true, relaxed.note);
    assert.notDeepEqual(relaxed.result.mesh.positions, crisp.result.mesh.positions);
    const crispHeights = frontHeights(crisp.result.mesh);
    const relaxedHeights = frontHeights(relaxed.result.mesh);
    assert.ok(Math.max(...relaxedHeights) < Math.max(...crispHeights), "smoothing lowers the sharp peak");
    assert.ok(relaxed.result.width > 0 && relaxed.result.height > 0);
  });

  it("bevels the top edge while keeping the base footprint", () => {
    const result = imageMesh.imageToMesh(solidPlate(16), {
      mode: "bevel",
      size: 1,
      thickness: 0.4,
      resolution: 16,
      bevel: 0.5,
    });
    assert.equal(result.ok, true, result.note);
    const positions = result.result.mesh.positions;
    const top = [];
    const base = [];
    for (let i = 0; i < positions.length; i += 3) {
      (positions[i + 1] > 0 ? top : base).push([positions[i], positions[i + 1], positions[i + 2]]);
    }
    assert.ok(top.length > 0 && base.length > 0);
    const topXs = top.map((point) => point[0]);
    const baseXs = base.map((point) => point[0]);
    assert.ok(Math.min(...topXs) > -0.5 && Math.max(...topXs) < 0.5, "the top surface is inset");
    assert.ok(Math.abs(Math.min(...baseXs) + 0.5) < 1e-6 && Math.abs(Math.max(...baseXs) - 0.5) < 1e-6);
    assert.ok(Math.abs(Math.max(...top.map((point) => point[1])) - 0.4) < 1e-6);
    assert.ok(Math.min(...top.map((point) => point[1])) < 0.4, "the rim is chamfered");
  });

  it("extrudes a marching-squares contour from the alpha edge", () => {
    const result = imageMesh.imageToMesh(diagonalPlate(), {
      mode: "contour",
      size: 2,
      thickness: 0.3,
      resolution: 24,
    });
    assert.equal(result.ok, true, result.note);
    const { mesh } = result.result;
    assert.ok(result.result.tris > 0);
    assert.equal(mesh.colors.length, mesh.positions.length);
    const heights = new Set(mesh.positions.filter((_, index) => index % 3 === 1).map((value) => value.toFixed(3)));
    assert.deepEqual([...heights].sort(), ["0.000", "0.300"]);
    const xs = mesh.positions.filter((_, index) => index % 3 === 0);
    assert.ok(Math.min(...xs) >= -1.0001 && Math.max(...xs) <= 1.0001);
    assert.ok(result.result.width <= 2 + 1e-6);
  });

  it("decimates lowpoly mode and snaps its palette", () => {
    const relief = imageMesh.imageToMesh(gradientPlate(32), { mode: "relief", resolution: 32 });
    const low = imageMesh.imageToMesh(gradientPlate(32), { mode: "lowpoly", resolution: 32, decimate: 0.3 });
    assert.equal(relief.ok, true, relief.note);
    assert.equal(low.ok, true, low.note);
    assert.ok(low.result.tris < relief.result.tris * 0.6, "lowpoly keeps fewer triangles");
    assert.equal(low.result.mesh.colors.length, low.result.mesh.positions.length);

    const snapped = imageMesh.imageToMesh(solidPlate(12), {
      mode: "flat",
      resolution: 12,
      palette: ["#ff0000"],
    });
    assert.equal(snapped.ok, true, snapped.note);
    const colors = snapped.result.mesh.colors;
    for (let i = 0; i < colors.length; i += 3) {
      assert.ok(Math.abs(colors[i] - 1) < 1e-6 && colors[i + 1] === 0 && colors[i + 2] === 0);
    }
  });

  it("folds origami with two-sided faceted triangles", () => {
    const result = imageMesh.imageToMesh(gradientPlate(), { mode: "origami", size: 1.5, thickness: 0.3, resolution: 24 });
    assert.equal(result.ok, true, result.note);
    const { mesh, cells, tris } = result.result;
    assert.equal(tris, cells * 4, "four triangles per cell");
    assert.equal(mesh.indices.length / 3, tris);
    assert.equal(mesh.positions.length / 3, cells * 12, "vertices are duplicated for hard normals");
    assert.equal(mesh.colors.length, mesh.positions.length);
    assert.ok(tris <= 8000 && mesh.positions.length / 3 <= 6000, "stays inside the mesh budget");

    const normals = [];
    for (let t = 0; t < mesh.indices.length; t += 3) {
      const ia = mesh.indices[t] * 3;
      const ib = mesh.indices[t + 1] * 3;
      const ic = mesh.indices[t + 2] * 3;
      const ab = [mesh.positions[ib] - mesh.positions[ia], mesh.positions[ib + 1] - mesh.positions[ia + 1], mesh.positions[ib + 2] - mesh.positions[ia + 2]];
      const ac = [mesh.positions[ic] - mesh.positions[ia], mesh.positions[ic + 1] - mesh.positions[ia + 1], mesh.positions[ic + 2] - mesh.positions[ia + 2]];
      const ny = ab[2] * ac[0] - ab[0] * ac[2];
      const length = Math.hypot(ab[1] * ac[2] - ab[2] * ac[1], ny, ab[0] * ac[1] - ab[1] * ac[0]);
      if (length > 1e-9) normals.push(ny / length);
    }
    assert.ok(normals.some((value) => value > 0.5), "front faces point up");
    assert.ok(normals.some((value) => value < -0.5), "reversed faces make the paper two-sided");
    const distinct = new Set(normals.map((value) => value.toFixed(2)));
    assert.ok(distinct.size > 4, `folds produce faceted normals (${distinct.size})`);

    const again = imageMesh.imageToMesh(gradientPlate(), { mode: "origami", size: 1.5, thickness: 0.3, resolution: 24 });
    assert.equal(again.ok, true);
    assert.deepEqual(again.result.mesh.positions, mesh.positions, "jitter is deterministic");

    const dense = imageMesh.imageToMesh(gradientPlate(), { mode: "origami", resolution: 64 });
    assert.equal(dense.ok, true, dense.note);
    assert.ok(dense.result.mesh.positions.length / 3 <= 6000, "dense sheets step down to fit the budget");
  });

  it("stacks voxels into luminance layers", () => {
    const result = imageMesh.imageToMesh(gradientPlate(), { mode: "voxel-stack", thickness: 0.6, size: 1 });
    assert.equal(result.ok, true, result.note);
    const levels = new Set(frontHeights(result.result.mesh).map((value) => value.toFixed(3)));
    assert.ok(levels.size >= 2, "gradient produces stepped layers");
    assert.ok(result.result.tris <= 8000);
    assert.ok(result.result.tris < result.result.cells * 4, "greedy runs beat one quad per cell");
  });

  it("greedily merges a flat voxel plate into a handful of quads", () => {
    const result = imageMesh.imageToMesh(solidPlate(), {
      mode: "voxel",
      size: 1,
      thickness: 0.25,
      resolution: 16,
    });
    assert.equal(result.ok, true, result.note);
    assert.equal(result.result.cells, 256);
    assert.equal(result.result.tris, 12, "one top, one bottom, and four wall runs");
    assert.ok(Math.abs(result.result.width - 1) < 1e-6);
    const heights = frontHeights(result.result.mesh);
    assert.ok(heights.length > 0);
    for (const height of heights) assert.ok(Math.abs(height - 0.25) < 1e-6);
    const xs = result.result.mesh.positions.filter((_, index) => index % 3 === 0);
    const ys = result.result.mesh.positions.filter((_, index) => index % 3 === 1);
    const zs = result.result.mesh.positions.filter((_, index) => index % 3 === 2);
    assert.ok(Math.abs(Math.min(...xs) + 0.5) < 1e-6 && Math.abs(Math.max(...xs) - 0.5) < 1e-6);
    assert.ok(Math.abs(Math.min(...zs) + 0.5) < 1e-6 && Math.abs(Math.max(...zs) - 0.5) < 1e-6);
    assert.equal(Math.min(...ys), 0, "the base stays on the ground");
    assert.ok(Math.abs(Math.max(...ys) - 0.25) < 1e-6);
  });

  it("keeps dense voxel grids inside the mesh budget after merging", () => {
    const result = imageMesh.imageToMesh(solidPlate(32), {
      mode: "voxel",
      size: 2,
      thickness: 0.4,
      resolution: 64,
    });
    assert.equal(result.ok, true, result.note);
    assert.equal(result.result.cols, 64, "the requested resolution is not stepped down");
    assert.ok(result.result.tris <= 8000);
    assert.ok(result.result.mesh.positions.length / 3 <= 6000);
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
    const result = opsModule.applyTool(scene, "meshwick_png_3d", {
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

  it("adds a bundled preset without a separate image", () => {
    const scene = typesModule.defaultScene();
    const result = opsModule.applyTool(scene, "meshwick_png_3d", { preset: "mylar-star-balloon" });
    assert.notEqual(result.ok, false, result.note);
    const node = result.scene.nodes[result.scene.nodes.length - 1];
    assert.equal(node.name, "Mylar Star Balloon");
    assert.ok(node.mesh && node.mesh.indices.length > 0);
    const unknown = opsModule.applyTool(scene, "meshwick_png_3d", { preset: "nope" });
    assert.equal(unknown.ok, false);
    assert.match(unknown.note, /unknown image preset/);
  });

  it("rejects a call without an image", () => {
    const scene = typesModule.defaultScene();
    const result = opsModule.applyTool(scene, "meshwick_png_3d", { mode: "relief" });
    assert.equal(result.ok, false);
    assert.match(result.note, /PNG data URL/);
  });
});

describe("Meshwick image-driven edits", () => {
  function plateNode() {
    const scene = typesModule.defaultScene();
    const added = opsModule.applyTool(scene, "meshwick_png_3d", {
      image: gradientPlate(),
      mode: "flat",
      thickness: 0.2,
      size: 2,
    });
    assert.notEqual(added.ok, false, added.note);
    return { scene: added.scene, node: added.scene.nodes[added.scene.nodes.length - 1] };
  }

  it("displaces a mesh up Y from a height field", () => {
    const { scene, node } = plateNode();
    const before = Math.max(...node.mesh.positions.filter((_, index) => index % 3 === 1));
    const moved = opsModule.applyTool(scene, "meshwick_displace", {
      id: node.id,
      image: gradientPlate(),
      amount: 0.5,
      axis: "y",
    });
    assert.notEqual(moved.ok, false, moved.note);
    const next = moved.scene.nodes.find((item) => item.id === node.id);
    const after = Math.max(...next.mesh.positions.filter((_, index) => index % 3 === 1));
    assert.ok(after > before + 0.3, `bright side rises (${before.toFixed(2)} -> ${after.toFixed(2)})`);
    assert.equal(next.mesh.positions.length, node.mesh.positions.length, "vertex order is preserved");
    assert.equal(next.mesh.indices.length, node.mesh.indices.length);
  });

  it("displaces along normals so side walls move sideways", () => {
    const { scene, node } = plateNode();
    const metrics = (mesh) => mesh.positions.filter((_, index) => index % 3 === 0);
    const moved = opsModule.applyTool(scene, "meshwick_displace", {
      id: node.id,
      image: gradientPlate(),
      amount: 0.4,
      axis: "normals",
    });
    assert.notEqual(moved.ok, false, moved.note);
    const next = moved.scene.nodes.find((item) => item.id === node.id);
    const before = metrics(node.mesh);
    const after = metrics(next.mesh);
    const shifted = before.some((value, index) => Math.abs(value - after[index]) > 0.02);
    assert.ok(shifted, "wall vertices move along their normals");
  });

  it("masks transparent pixels by default and unmasks with mask false", () => {
    const { scene, node } = plateNode();
    const span = Math.max(...node.mesh.positions.filter((_, index) => index % 3 === 0)) -
      Math.min(...node.mesh.positions.filter((_, index) => index % 3 === 0));
    const minX = Math.min(...node.mesh.positions.filter((_, index) => index % 3 === 0));
    const sample = (mesh) => {
      const moved = [];
      const still = [];
      for (let i = 0; i < mesh.positions.length; i += 3) {
        const u = (mesh.positions[i] - minX) / span;
        if (u > 0.8) still.push([i, mesh.positions[i + 1]]);
        if (u < 0.2) moved.push([i, mesh.positions[i + 1]]);
      }
      return { moved, still };
    };
    const masked = opsModule.applyTool(scene, "meshwick_displace", {
      id: node.id,
      image: cutoutPlate(),
      amount: 0.6,
      axis: "y",
    });
    assert.notEqual(masked.ok, false, masked.note);
    const afterMask = masked.scene.nodes.find((item) => item.id === node.id).mesh;
    const maskedSample = sample(afterMask);
    assert.ok(maskedSample.moved.length > 0 && maskedSample.still.length > 0, "both halves have vertices");
    for (const [index] of maskedSample.moved) {
      assert.ok(afterMask.positions[index + 1] > node.mesh.positions[index + 1] + 0.1, "opaque side rises");
    }
    for (const [index, y] of maskedSample.still) {
      assert.ok(Math.abs(afterMask.positions[index + 1] - y) < 1e-6, "transparent side stays flat");
    }

    const full = opsModule.applyTool(scene, "meshwick_displace", {
      id: node.id,
      image: cutoutPlate(),
      amount: 0.6,
      axis: "y",
      mask: false,
    });
    assert.notEqual(full.ok, false, full.note);
    const afterFull = full.scene.nodes.find((item) => item.id === node.id).mesh;
    for (const [index] of sample(afterFull).still) {
      assert.ok(afterFull.positions[index + 1] > node.mesh.positions[index + 1] + 0.3, "mask false raises the bright background");
    }
  });

  it("pins transparent pixels for later sculpt operations and clears the mask", () => {
    const { scene, node } = plateNode();
    const masked = opsModule.applyTool(scene, "meshwick_image_mask", {
      id: node.id,
      image: cutoutPlate(),
      threshold: 128,
    });
    assert.notEqual(masked.ok, false, masked.note);
    const next = masked.scene.nodes.find((item) => item.id === node.id);
    assert.equal(next.mesh.mask.length, node.mesh.positions.length / 3);
    assert.ok(next.mesh.mask.some((value) => value > 0.99), "opaque pixels stay free");
    assert.ok(next.mesh.mask.some((value) => value < 0.01), "transparent pixels are pinned");
    const restored = typesModule.sanitizeScene(JSON.parse(JSON.stringify(masked.scene)));
    assert.deepEqual(restored.nodes.find((item) => item.id === node.id).mesh.mask, next.mesh.mask, "the mask survives a project round trip");

    const minX = Math.min(...node.mesh.positions.filter((_, index) => index % 3 === 0));
    const maxX = Math.max(...node.mesh.positions.filter((_, index) => index % 3 === 0));
    const spanX = maxX - minX;
    const right = [];
    for (let i = 0; i < node.mesh.positions.length; i += 3) {
      if ((node.mesh.positions[i] - minX) / spanX > 0.8) right.push(i);
    }
    const shaped = opsModule.applyTool(masked.scene, "meshwick_sculpt", { id: node.id, op: "inflate", amount: 0.08 });
    assert.notEqual(shaped.ok, false, shaped.note);
    const after = shaped.scene.nodes.find((item) => item.id === node.id).mesh;
    for (const i of right) {
      assert.ok(Math.abs(after.positions[i] - node.mesh.positions[i]) < 1e-6, "pinned vertices do not move");
      assert.ok(Math.abs(after.positions[i + 1] - node.mesh.positions[i + 1]) < 1e-6, "pinned vertices keep their height");
    }

    const cleared = opsModule.applyTool(shaped.scene, "meshwick_image_mask", { id: node.id, clear: true });
    assert.notEqual(cleared.ok, false, cleared.note);
    assert.equal(cleared.scene.nodes.find((item) => item.id === node.id).mesh.mask, undefined);
  });

  it("inverts the mask and drops it when the vertex order changes", () => {
    const { scene, node } = plateNode();
    const masked = opsModule.applyTool(scene, "meshwick_image_mask", { id: node.id, image: cutoutPlate(), invert: true });
    assert.notEqual(masked.ok, false, masked.note);
    const withMask = masked.scene.nodes.find((item) => item.id === node.id).mesh;
    assert.ok(withMask.mask.some((value) => value > 0.99), "transparent side is free when inverted");
    assert.ok(withMask.mask.some((value) => value < 0.01), "opaque side is pinned when inverted");

    const divided = opsModule.applyTool(masked.scene, "meshwick_sculpt", { id: node.id, op: "decimate", ratio: 0.5 });
    assert.notEqual(divided.ok, false, divided.note);
    assert.equal(divided.scene.nodes.find((item) => item.id === node.id).mesh.mask, undefined);
  });

  it("snaps vertex colours to a palette", () => {
    const { scene, node } = plateNode();
    const snapped = opsModule.applyTool(scene, "meshwick_palette", {
      id: node.id,
      colors: ["#000000", "#ffffff"],
    });
    assert.notEqual(snapped.ok, false, snapped.note);
    const next = snapped.scene.nodes.find((item) => item.id === node.id);
    assert.equal(next.mesh.colors.length, node.mesh.colors.length);
    for (const value of next.mesh.colors) {
      assert.ok(Math.abs(value) < 1e-6 || Math.abs(value - 1) < 1e-6, "only palette values remain");
    }
    assert.match(snapped.note, /2 palette colours/);
  });

  it("dithers across three swatches", () => {
    const { scene, node } = plateNode();
    const dithered = opsModule.applyTool(scene, "meshwick_palette", {
      id: node.id,
      colors: ["#000000", "#808080", "#ffffff"],
      dither: true,
    });
    assert.notEqual(dithered.ok, false, dithered.note);
    assert.match(dithered.note, /3 of 3 palette colours/);
  });

  it("reports a bad displacement image and an empty palette", () => {
    const { scene, node } = plateNode();
    const badImage = opsModule.applyTool(scene, "meshwick_displace", {
      id: node.id,
      image: asDataUrl(Buffer.from("hello")),
    });
    assert.equal(badImage.ok, false);
    assert.match(badImage.note, /decode/i);
    const badColours = opsModule.applyTool(scene, "meshwick_palette", { id: node.id, colors: ["nope"] });
    assert.equal(badColours.ok, false);
    assert.match(badColours.note, /hex/);
  });

  it("keeps the palette pure and stable for the same mesh", () => {
    const { node } = plateNode();
    const first = imageOps.paletteMesh(node.mesh, ["#101010", "#f0e0c0"], { dither: true });
    const second = imageOps.paletteMesh(node.mesh, ["#101010", "#f0e0c0"], { dither: true });
    assert.ok(!("error" in first));
    assert.deepEqual(first.mesh.colors, second.mesh.colors);
  });
});
