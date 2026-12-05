/**
 * Regenerates the tool reference and schema index from the MCP catalog.
 * Run with `npm run docs:tools`; scripts/meshwick-tool-docs.test.mjs fails when
 * the committed files no longer match the catalog.
 */

import { writeFile } from "node:fs/promises";
import path from "node:path";
import { createServer } from "vite";

const root = process.cwd();
const server = await createServer({
  configFile: false,
  root,
  appType: "custom",
  logLevel: "error",
  resolve: { alias: { "@": path.resolve(root, "src") } },
  server: { middlewareMode: true },
});

try {
  const catalog = await server.ssrLoadModule("/src/lib/meshwick/catalog.ts");
  const docs = await server.ssrLoadModule("/src/lib/meshwick/tool-docs.ts");
  const tools = catalog.TOOLS;
  await writeFile(path.join(root, docs.TOOL_DOCS_PATH), docs.renderToolDocs(tools), "utf8");
  await writeFile(path.join(root, docs.TOOL_SCHEMA_PATH), docs.renderToolSchemaIndex(tools), "utf8");
  console.log(`wrote ${docs.TOOL_DOCS_PATH} and ${docs.TOOL_SCHEMA_PATH} for ${tools.length} tools`);
} finally {
  await server.close();
}
