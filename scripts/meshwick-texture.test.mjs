import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { createServer } from "vite";

let server;
let types;
let drawTexture;

function recordingContext() {
  const calls = {};
  const state = {};
  const context = new Proxy(state, {
    get(target, property) {
      if (property in target) return target[property];
      return (...args) => {
        calls[property] = (calls[property] ?? 0) + 1;
        void args;
      };
    },
    set(target, property, value) {
      target[property] = value;
      return true;
    },
  });
  return { context, calls };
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
  const [typesModule, drawModule] = await Promise.all([
    load("/src/lib/meshwick/types.ts"),
    load("/src/lib/meshwick/draw-texture.ts"),
  ]);
  types = typesModule;
  drawTexture = drawModule.drawTexture;
});

after(async () => {
  await server?.close();
});

describe("Meshwick circuit texture", () => {
  it("is a selectable material texture", () => {
    assert.equal(types.isTexture("circuit"), true);
    assert.equal(types.material({ texture: "circuit" }).texture, "circuit");
  });

  it("paints traces, pads, and chips without a browser canvas", () => {
    const { context, calls } = recordingContext();
    drawTexture("circuit", context, 256, 256);
    assert.ok(calls.fillRect >= 30, `board and pins are filled (${calls.fillRect})`);
    assert.ok(calls.beginPath >= 30, "traces and pads use paths");
    assert.ok(calls.moveTo >= 24 && calls.lineTo >= 72, "traces bend across the board");
    assert.ok(calls.stroke >= 24, "traces and the board ring are stroked");
    assert.ok(calls.arc >= 40, "pads and vias are round");
    assert.ok(calls.strokeRect >= 5, "chip bodies are outlined");
  });

  it("bakes the same board every time", () => {
    const first = recordingContext();
    const second = recordingContext();
    drawTexture("circuit", first.context, 256, 256);
    drawTexture("circuit", second.context, 256, 256);
    assert.deepEqual(first.calls, second.calls);
  });
});
