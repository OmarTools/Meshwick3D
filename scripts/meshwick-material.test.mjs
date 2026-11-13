import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { createServer } from "vite";

let server;
let types;
let ops;

function shard(material) {
  return {
    id: "shard",
    name: "Shard",
    kind: "primitive",
    shape: "box",
    params: {},
    position: [0, 0, 0],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    pivot: [0, 0, 0],
    material,
    visible: true,
  };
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
  const [typesModule, opsModule] = await Promise.all([
    load("/src/lib/meshwick/types.ts"),
    load("/src/lib/meshwick/ops.ts"),
  ]);
  types = typesModule;
  ops = opsModule;
});

after(async () => {
  await server?.close();
});

describe("Meshwick glow and transparency materials", () => {
  it("normalizes emission and opacity in the schema", () => {
    const base = types.material();
    assert.equal(base.emissive, "#000000");
    assert.equal(base.emissiveIntensity, 0);
    assert.equal(base.opacity, 1);

    const lit = types.material({ emissive: "#FF6A1A", emissiveIntensity: 12, opacity: 0.01 });
    assert.equal(lit.emissive, "#ff6a1a", "hex is lowercased");
    assert.equal(lit.emissiveIntensity, 5, "intensity clamps to 5");
    assert.equal(lit.opacity, 0.15, "opacity clamps to the visible minimum");

    const dim = types.material({ emissive: "#00ff88", emissiveIntensity: -3 });
    assert.equal(dim.emissiveIntensity, 0, "intensity clamps to 0");
    assert.equal(types.mergeMaterial(base, { opacity: 0 }).opacity, 0.15);
  });

  it("patches glow and transparency through meshwick_set_material", () => {
    const scene = { ...types.defaultScene(), nodes: [shard(types.material({ color: "#808080" }))] };
    const result = ops.applyTool(scene, "meshwick_set_material", {
      id: "shard",
      emissive: "#FF6A1A",
      emissiveIntensity: 2.4,
      opacity: 0.35,
    });
    assert.notEqual(result.ok, false, result.note);
    const patched = result.scene.nodes.find((node) => node.id === "shard").material;
    assert.equal(patched.emissive, "#ff6a1a");
    assert.equal(patched.emissiveIntensity, 2.4);
    assert.equal(patched.opacity, 0.35);

    const clamped = ops.applyTool(result.scene, "meshwick_set_material", {
      id: "shard",
      material: { emissiveIntensity: 99, opacity: 0 },
    });
    assert.notEqual(clamped.ok, false, clamped.note);
    const dimmed = clamped.scene.nodes.find((node) => node.id === "shard").material;
    assert.equal(dimmed.emissiveIntensity, 5);
    assert.equal(dimmed.opacity, 0.15);
    assert.equal(dimmed.emissive, "#ff6a1a", "untouched glow colour survives");
  });

  it("keeps glow and opacity through a project round trip", () => {
    const scene = {
      ...types.defaultScene(),
      nodes: [shard(types.material({ color: "#404040", emissive: "#22ccff", emissiveIntensity: 1.6, opacity: 0.5 }))],
    };
    const restored = types.sanitizeScene(JSON.parse(JSON.stringify(scene)));
    const material = restored.nodes.find((node) => node.id === "shard").material;
    assert.equal(material.emissive, "#22ccff");
    assert.equal(material.emissiveIntensity, 1.6);
    assert.equal(material.opacity, 0.5);
  });
});
