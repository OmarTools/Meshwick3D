import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { createServer } from "vite";

let server;
let shadeMesh;

before(async () => {
  server = await createServer({
    configFile: false,
    root: process.cwd(),
    appType: "custom",
    logLevel: "error",
    resolve: { alias: { "@": path.resolve(process.cwd(), "src") } },
    server: { middlewareMode: true },
  });
  shadeMesh = (await server.ssrLoadModule("/src/lib/meshwick/shading.ts")).shadeMesh;
});

after(async () => {
  await server?.close();
});

/** One cube with eight shared vertices, consistent outward winding. */
function cube() {
  return {
    positions: [
      -1, -1, -1, 1, -1, -1, 1, -1, 1, -1, -1, 1,
      -1, 1, -1, 1, 1, -1, 1, 1, 1, -1, 1, 1,
    ],
    indices: [
      0, 1, 2, 0, 2, 3,
      4, 6, 5, 4, 7, 6,
      0, 4, 5, 0, 5, 1,
      3, 2, 6, 3, 6, 7,
      0, 3, 7, 0, 7, 4,
      1, 5, 6, 1, 6, 2,
    ],
  };
}

const diagonal = 1 / Math.sqrt(3);

function normalAt(shaded, corner) {
  return [shaded.normals[corner * 3], shaded.normals[corner * 3 + 1], shaded.normals[corner * 3 + 2]];
}

function close(actual, expected, epsilon = 1e-5) {
  assert.equal(actual.length, expected.length);
  for (let i = 0; i < actual.length; i += 1) {
    assert.ok(Math.abs(actual[i] - expected[i]) <= epsilon, `${actual[i]} is within ${epsilon} of ${expected[i]}`);
  }
}

describe("Meshwick shading", () => {
  it("keeps every triangle hard in flat mode", () => {
    const shaded = shadeMesh(cube(), "flat");
    assert.equal(shaded.normals.length, cube().indices.length * 3);
    close(normalAt(shaded, 0), [0, -1, 0]);
    close(normalAt(shaded, 12), [0, 0, -1]);
    close(normalAt(shaded, 24), [-1, 0, 0]);
  });

  it("averages area-weighted normals across coincident positions in smooth mode", () => {
    const shaded = shadeMesh(cube(), "smooth");
    for (const corner of [0, 12, 24]) close(normalAt(shaded, corner), [-diagonal, -diagonal, -diagonal]);
    // This corner touches four triangles (one bottom, two back, one left), so
    // area weighting tilts its normal rather than producing a uniform diagonal.
    close(normalAt(shaded, 5), [-Math.sqrt(6) / 6, -Math.sqrt(6) / 6, Math.sqrt(6) / 3]);
  });

  it("keeps box edges hard at a 30 degree crease", () => {
    const shaded = shadeMesh(cube(), "creased", 30);
    close(normalAt(shaded, 0), [0, -1, 0]);
    close(normalAt(shaded, 12), [0, 0, -1]);
    close(normalAt(shaded, 24), [-1, 0, 0]);
  });

  it("smooths across edges once the crease angle covers them", () => {
    const shaded = shadeMesh(cube(), "creased", 180);
    close(normalAt(shaded, 0), [-diagonal, -diagonal, -diagonal]);
    close(normalAt(shaded, 12), [-diagonal, -diagonal, -diagonal]);
  });
});
