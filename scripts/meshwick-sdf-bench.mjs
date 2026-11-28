#!/usr/bin/env node
/**
 * Measured Surface Nets resolution trade-off for the README's Field notes.
 *
 *   node scripts/meshwick-sdf-bench.mjs
 *
 * Meshes one unit sphere at several SDF resolutions and reports what each
 * resolution costs (triangles, contract-check time) and what it buys (volume
 * error against the closed form 4/3 pi r^3, minimum wall). Single-mesh
 * measurements only: no boolean in the loop, so every number is attributable to
 * the mesher and the contract engine.
 */
import { createServer } from "vite";
import path from "node:path";

const root = process.cwd();
const server = await createServer({
  configFile: false,
  root,
  appType: "custom",
  logLevel: "error",
  resolve: { alias: { "@": path.resolve(root, "src") } },
  server: { middlewareMode: true },
});

const [ops, types, check] = await Promise.all([
  server.ssrLoadModule("/src/lib/meshwick/ops.ts"),
  server.ssrLoadModule("/src/lib/meshwick/types.ts"),
  server.ssrLoadModule("/src/lib/meshwick/check.ts"),
]);

const RADIUS = 1;
const TRUE_VOLUME = (4 / 3) * Math.PI * RADIUS ** 3;
const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

function sdfSphere(resolution) {
  const result = ops.applyTool(types.defaultScene(), "meshwick_sdf", {
    tree: { op: "sphere", radius: RADIUS, position: [0, 1, 0] },
    resolution,
  });
  return result.scene.nodes[0]?.mesh ?? null;
}

const rows = [];
for (const resolution of [10, 12, 14, 16, 18, 20, 22]) {
  const mesh = sdfSphere(resolution);
  if (!mesh) {
    rows.push({ resolution, error: "rejected (triangle cap)" });
    continue;
  }
  const samples = [];
  let report;
  for (let i = 0; i < 5; i += 1) {
    const start = performance.now();
    report = check.checkMesh(mesh, { watertight: true });
    samples.push(performance.now() - start);
  }
  rows.push({
    resolution,
    triangles: mesh.indices.length / 3,
    volume: Number(report.stats.volume.toFixed(4)),
    volumeErrorPct: Number((((report.stats.volume - TRUE_VOLUME) / TRUE_VOLUME) * 100).toFixed(2)),
    minWall: Number((report.stats.minWall ?? 0).toFixed(3)),
    checkMs: Number(median(samples).toFixed(1)),
    pass: report.pass,
    issues: report.issues.length,
  });
}

console.log(
  JSON.stringify(
    {
      node: process.version,
      platform: `${process.platform} ${process.arch}`,
      trueVolume: Number(TRUE_VOLUME.toFixed(4)),
      rows,
    },
    null,
    2,
  ),
);
await server.close();
