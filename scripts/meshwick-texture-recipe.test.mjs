import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { createServer } from "vite";

let server;
let recipes;
let ops;
let types;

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
  const [recipeModule, opsModule, typesModule] = await Promise.all([
    load("/src/lib/meshwick/texture-recipe.ts"),
    load("/src/lib/meshwick/ops.ts"),
    load("/src/lib/meshwick/types.ts"),
  ]);
  recipes = recipeModule;
  ops = opsModule;
  types = typesModule;
});

after(async () => {
  await server?.close();
});

function build(options) {
  const result = recipes.buildTextureRecipe({ size: 64, ...options });
  assert.ok(!result.error, result.error);
  return result;
}

const PNG = /^data:image\/png;base64,/;

describe("Meshwick texture recipes", () => {
  it("builds every preset into an albedo, normal, and ORM set", () => {
    for (const preset of recipes.TEXTURE_RECIPE_PRESETS) {
      const result = build({ preset });
      assert.equal(result.recipe.op, "ramp", preset);
      assert.match(result.albedo.image, PNG, preset);
      assert.match(result.normal.image, PNG, preset);
      assert.match(result.metallicRoughness.image, PNG, preset);
      assert.equal(result.size, 64);
      assert.ok(result.albedo.image.length > 100, preset);
    }
  });

  it("round-trips a returned recipe and changes one node", () => {
    const first = build({ preset: "stone" });
    const again = build({ recipe: first.recipe });
    assert.equal(again.albedo.image, first.albedo.image);

    const edited = structuredClone(first.recipe);
    edited.colorB = "#ff0000";
    const changed = build({ recipe: edited });
    assert.notEqual(changed.albedo.image, first.albedo.image);
    assert.equal(changed.recipe.colorB, "#ff0000");
  });

  it("evaluates noise, bricks, wood, weave, blend, warp, levels, blur, and ramp", () => {
    const graph = {
      op: "ramp",
      colorA: "#101010",
      colorB: "#f0e0c0",
      colorC: "#8a4b26",
      children: [
        {
          op: "blur",
          radius: 1,
          children: [
            {
              op: "warp",
              amount: 0.12,
              frequency: 5,
              children: [
                {
                  op: "levels",
                  low: 0.15,
                  high: 0.85,
                  gamma: 1.2,
                  children: [
                    {
                      op: "blend",
                      mode: "multiply",
                      amount: 0.7,
                      children: [
                        { op: "noise", frequency: 6, octaves: 4 },
                        { op: "wood", rings: 9, warp: 0.4, children: [] },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    };
    const result = build({ recipe: graph });
    assert.match(result.albedo.image, PNG);
    assert.match(result.normal.image, PNG);

    for (const leaf of [
      { op: "bricks", rows: 5, columns: 3, mortar: 0.08, children: [] },
      { op: "weave", threads: 12, children: [] },
    ]) {
      const leafResult = build({
        recipe: { op: "ramp", colorA: "#000000", colorB: "#ffffff", children: [leaf] },
      });
      assert.match(leafResult.albedo.image, PNG);
    }
  });

  it("rejects invalid roots, nodes, and trees", () => {
    assert.match(recipes.buildTextureRecipe({ recipe: { op: "noise", frequency: 4, children: [] } }).error, /root must be a ramp/);
    assert.match(
      recipes.buildTextureRecipe({ recipe: { op: "ramp", children: [{ op: "dragon", children: [] }] } }).error,
      /unknown recipe node/,
    );
    assert.match(
      recipes.buildTextureRecipe({ recipe: { op: "ramp", children: [{ op: "blend", children: [{ op: "noise" }] }] } }).error,
      /needs 2 children/,
    );
    assert.match(recipes.buildTextureRecipe({ preset: "marble" }).error, /preset must be one of/);
  });

  it("applies recipe maps through the scene tool", () => {
    const added = ops.applyTool(types.defaultScene(), "meshwick_add_primitive", { shape: "box" });
    const id = added.scene.nodes[0].id;
    const applied = ops.applyTool(added.scene, "meshwick_texture_recipe", {
      id,
      preset: "brick",
      size: 64,
      apply: true,
      applyMaps: true,
    });
    assert.notEqual(applied.ok, false);
    const material = applied.scene.nodes[0].material;
    assert.match(material.image, PNG);
    assert.match(material.normalImage, PNG);
    assert.match(material.metallicRoughnessImage, PNG);
    assert.equal(material.imageName, "recipe-brick-albedo.png");
    assert.equal(material.color, "#ffffff");

    const inspected = JSON.parse(applied.note);
    assert.equal(inspected.recipe.op, "ramp");
    assert.equal(inspected.applied, id);
    assert.equal(inspected.preset, "brick");
  });
});
