import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { createServer } from "vite";

let server;
let permalink;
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
  permalink = await server.ssrLoadModule("/src/lib/meshwick/permalink.ts");
  types = await server.ssrLoadModule("/src/lib/meshwick/types.ts");
});

after(async () => {
  await server?.close();
});

const scene = () =>
  types.sanitizeScene({
    name: "Permalink test",
    environment: "dusk",
    nodes: [
      {
        id: "n1",
        name: "Crate",
        kind: "kit",
        shape: "crate",
        position: [1.2, 0, -0.4],
        rotation: [0, 30, 0],
        scale: [1, 1, 1],
        material: { color: "#8d5a32", texture: "wood" },
      },
    ],
  });

describe("scene permalinks", () => {
  it("round-trips a scene through the hash", async () => {
    const encoded = await permalink.encodeScenePermalink(scene());
    assert.equal(encoded.ok, true);
    assert.match(encoded.hash, /^#scene=[zu][A-Za-z0-9_-]+$/);
    const decoded = await permalink.decodeScenePermalink(encoded.hash);
    assert.equal(decoded.ok, true);
    assert.equal(decoded.scene.name, "Permalink test");
    assert.equal(decoded.scene.environment, "dusk");
    assert.equal(decoded.scene.nodes.length, 1);
    assert.equal(decoded.scene.nodes[0].name, "Crate");
    assert.deepEqual(decoded.scene.nodes[0].position, [1.2, 0, -0.4]);
  });

  it("is much smaller than the JSON it carries", async () => {
    const base = scene();
    const nodes = Array.from({ length: 12 }, (_, index) => ({
      ...base.nodes[0],
      id: `n${index + 1}`,
      name: `Crate ${index + 1}`,
      position: [index, 0, 0],
    }));
    const big = types.sanitizeScene({ ...base, nodes });
    const encoded = await permalink.encodeScenePermalink(big);
    assert.equal(encoded.ok, true);
    assert.ok(encoded.hash.length < JSON.stringify(big).length);
    const decoded = await permalink.decodeScenePermalink(encoded.hash);
    assert.equal(decoded.ok, true);
    assert.equal(decoded.scene.nodes.length, 12);
  });

  it("accepts the hash with or without its prefix", async () => {
    const encoded = await permalink.encodeScenePermalink(scene());
    const bare = encoded.hash.slice(permalink.PERMALINK_PREFIX.length);
    const decoded = await permalink.decodeScenePermalink(bare);
    assert.equal(decoded.ok, true);
    assert.equal(decoded.scene.nodes.length, 1);
  });

  it("refuses a scene that cannot fit in a link and says why", async () => {
    const blob = Array.from({ length: 6000 }, () => crypto.randomUUID()).join("");
    const heavy = types.sanitizeScene({
      ...scene(),
      nodes: [{ ...scene().nodes[0], material: { color: "#ffffff", image: `data:image/png;base64,${blob}` } }],
    });
    const encoded = await permalink.encodeScenePermalink(heavy);
    assert.equal(encoded.ok, false);
    assert.match(encoded.error, /cap/);
    assert.match(encoded.error, /project/);
  });

  it("rejects damaged, foreign and empty links", async () => {
    assert.equal((await permalink.decodeScenePermalink("#scene=")).ok, false);
    assert.equal((await permalink.decodeScenePermalink("#scene=zzzz")).ok, false);
    assert.equal((await permalink.decodeScenePermalink("#other=abc")).ok, false);
    const empty = await permalink.decodeScenePermalink(
      "#scene=u" + Buffer.from(JSON.stringify({ nodes: [], lights: [] })).toString("base64url"),
    );
    assert.equal(empty.ok, false);
    assert.match(empty.error, /empty scene/);
  });

  it("sanitises whatever the link contains", async () => {
    const hostile = Buffer.from(
      JSON.stringify({ name: "x", nodes: [{ id: "n1", name: "Crate", kind: "kit", shape: "crate", position: [0, 0, 0], bogus: { deep: true } }] }),
    ).toString("base64url");
    const decoded = await permalink.decodeScenePermalink(`#scene=u${hostile}`);
    assert.equal(decoded.ok, true);
    assert.equal(decoded.scene.nodes.length, 1);
    assert.equal(decoded.scene.nodes[0].bogus, undefined);
  });
});

describe("tool docs", () => {
  it("keeps docs/tools.md in step with the catalog", async () => {
    const docs = await server.ssrLoadModule("/src/lib/meshwick/tool-docs.ts");
    const catalog = await server.ssrLoadModule("/src/lib/meshwick/catalog.ts");
    const committed = await readFile(path.join(process.cwd(), docs.TOOL_DOCS_PATH), "utf8");
    assert.equal(
      committed,
      docs.renderToolDocs(catalog.TOOLS),
      "docs/tools.md is stale; run npm run docs:tools",
    );
  });

  it("keeps docs/tools.schema.json in step with the catalog", async () => {
    const docs = await server.ssrLoadModule("/src/lib/meshwick/tool-docs.ts");
    const catalog = await server.ssrLoadModule("/src/lib/meshwick/catalog.ts");
    const committed = await readFile(path.join(process.cwd(), docs.TOOL_SCHEMA_PATH), "utf8");
    assert.equal(
      committed,
      docs.renderToolSchemaIndex(catalog.TOOLS),
      "docs/tools.schema.json is stale; run npm run docs:tools",
    );
  });

  it("documents every tool once, with its required arguments", async () => {
    const docs = await server.ssrLoadModule("/src/lib/meshwick/tool-docs.ts");
    const catalog = await server.ssrLoadModule("/src/lib/meshwick/catalog.ts");
    const text = docs.renderToolDocs(catalog.TOOLS);
    for (const tool of catalog.TOOLS) {
      assert.equal(text.split(`## \`${tool.name}\``).length - 1, 1, `${tool.name} should appear once`);
    }
    assert.match(text, /## `meshwick_add_kit`[\s\S]*\| `kit` \| string \| yes \|/);
  });
});
