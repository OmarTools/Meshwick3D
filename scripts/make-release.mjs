#!/usr/bin/env node
/**
 * Package the standalone Nitro server in .output into release archives.
 *
 *   MESHWICK_NITRO_PRESET=node-server npm run build
 *   node scripts/make-release.mjs
 *
 * Adds the runtime assets Nitro does not trace (PGLite and Manifold WASM), stages
 * the launchers from packaging/, and writes:
 *   artifacts/release/meshwick-<version>-windows.zip
 *   artifacts/release/meshwick-<version>-unix.tar.gz
 *   artifacts/release/RELEASE_NOTES.md
 */

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  closeSync,
  cpSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateRawSync } from "node:zlib";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const version = typeof pkg.version === "string" ? pkg.version.trim() : "";
if (!version) {
  console.error("package.json has no version; set one before packaging a release.");
  process.exit(1);
}

const outputDir = join(root, ".output");
const libsDir = join(outputDir, "server", "_libs");
if (!existsSync(join(outputDir, "server", "index.mjs"))) {
  console.error(
    "Missing .output/server/index.mjs. Build first with MESHWICK_NITRO_PRESET=node-server.",
  );
  process.exit(1);
}

// Nitro bundles these packages as code but cannot see the files they read at
// runtime via import.meta.url, so the release copies them next to the bundle.
const runtimeAssets = [
  ["node_modules/@electric-sql/pglite/dist/pglite.data", "pglite.data"],
  ["node_modules/@electric-sql/pglite/dist/pglite.wasm", "pglite.wasm"],
  ["node_modules/@electric-sql/pglite/dist/initdb.wasm", "initdb.wasm"],
  ["node_modules/manifold-3d/manifold.wasm", "manifold.wasm"],
];
for (const [source, name] of runtimeAssets) {
  const from = join(root, source);
  if (!existsSync(from)) {
    console.error(`Missing runtime asset ${source}. Run npm ci first.`);
    process.exit(1);
  }
  cpSync(from, join(libsDir, name));
}

const releaseDir = join(root, "artifacts", "release");
const folderName = `meshwick-${version}`;
const staging = join(releaseDir, folderName);
rmSync(releaseDir, { recursive: true, force: true });
mkdirSync(releaseDir, { recursive: true });

cpSync(outputDir, join(staging, ".output"), { recursive: true });
for (const file of ["start.mjs", "Start Meshwick.cmd", "start-meshwick.sh", "README.txt"]) {
  cpSync(join(root, "packaging", file), join(staging, file));
}
cpSync(join(root, "LICENSE"), join(staging, "LICENSE"));
cpSync(join(root, "bin", "meshwick-mcp.mjs"), join(staging, "meshwick-mcp.mjs"));
if (process.platform !== "win32") chmodSync(join(staging, "start-meshwick.sh"), 0o755);

const tarName = `${folderName}-unix.tar.gz`;
const tarPath = join(releaseDir, tarName);
// A relative archive name keeps GNU tar on Windows from reading the drive colon as a remote host.
const tar = spawnSync("tar", ["-czf", tarName, folderName], { cwd: releaseDir, stdio: "inherit" });
if (tar.error || tar.status !== 0) {
  console.error(`tar failed: ${tar.error?.message ?? `exit ${tar.status}`}`);
  process.exit(1);
}

// A small dependency-free zip writer, so a release does not need `zip` on the host.
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function dosDateTime(date) {
  const year = Math.max(1980, date.getFullYear());
  const time =
    (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2);
  const day = ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  return { time, day };
}

function walk(dir) {
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name),
  )) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...walk(full));
    else if (entry.isFile()) files.push(full);
  }
  return files;
}

function writeZip(zipPath, sourceDir, topName) {
  const fd = openSync(zipPath, "w");
  let offset = 0;
  const write = (buffer) => {
    writeSync(fd, buffer, 0, buffer.length, offset);
    offset += buffer.length;
  };
  const entries = [];
  for (const file of walk(sourceDir)) {
    const rel = relative(sourceDir, file).split(sep).join("/");
    const name = Buffer.from(`${topName}/${rel}`, "utf8");
    const data = readFileSync(file);
    const crc = crc32(data);
    const deflated = deflateRawSync(data, { level: 9 });
    const useDeflate = deflated.length < data.length;
    const payload = useDeflate ? deflated : data;
    const method = useDeflate ? 8 : 0;
    const { time, day } = dosDateTime(statSync(file).mtime);
    const localOffset = offset;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // UTF-8 names
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(day, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(payload.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    write(local);
    write(name);
    write(payload);
    const mode = rel.endsWith(".sh") ? 0o100755 : 0o100644;
    entries.push({
      name,
      method,
      time,
      day,
      crc,
      compSize: payload.length,
      size: data.length,
      localOffset,
      mode,
    });
  }
  const centralStart = offset;
  for (const entry of entries) {
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE((3 << 8) | 20, 4); // made by Unix, spec 2.0
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(entry.method, 10);
    central.writeUInt16LE(entry.time, 12);
    central.writeUInt16LE(entry.day, 14);
    central.writeUInt32LE(entry.crc, 16);
    central.writeUInt32LE(entry.compSize, 20);
    central.writeUInt32LE(entry.size, 24);
    central.writeUInt16LE(entry.name.length, 28);
    central.writeUInt32LE((entry.mode << 16) >>> 0, 38);
    central.writeUInt32LE(entry.localOffset, 42);
    write(central);
    write(entry.name);
  }
  const centralSize = offset - centralStart;
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(centralStart, 16);
  write(eocd);
  closeSync(fd);
}

const zipName = `${folderName}-windows.zip`;
const zipPath = join(releaseDir, zipName);
writeZip(zipPath, staging, folderName);

const sha256 = (path) => createHash("sha256").update(readFileSync(path)).digest("hex");
const notes = `Meshwick ${version} — standalone release

Download one archive, unpack it, and start it. No clone and no install step;
you only need Node.js 22 or newer from https://nodejs.org/.

| File | Platform | Start |
| --- | --- | --- |
| \`${zipName}\` | Windows | Unpack, then double-click \`Start Meshwick.cmd\`. |
| \`${folderName}-unix.tar.gz\` | Linux and macOS | \`tar -xzf ${folderName}-unix.tar.gz\`, then run \`./start-meshwick.sh\`. |

The launcher starts the studio on http://127.0.0.1:8080 (or the next free port
if 8080 is busy) and opens your browser. The MCP endpoint is printed in the
launcher window, usually http://127.0.0.1:8080/api/mcp. Projects and traces
stay in the \`.meshwick\` folder inside the unpacked directory. Everything runs
locally; Forge uses its pattern planner unless you set a model key.

SHA-256:

- \`${zipName}\`: \`${sha256(zipPath)}\`
- \`${folderName}-unix.tar.gz\`: \`${sha256(tarPath)}\`
`;
writeFileSync(join(releaseDir, "RELEASE_NOTES.md"), notes);

const size = (path) => `${(statSync(path).size / (1024 * 1024)).toFixed(1)} MB`;
console.log(`Packaged ${folderName} (${size(zipPath)} zip, ${size(tarPath)} tar.gz)`);
console.log(`  ${relative(root, zipPath)}`);
console.log(`  ${relative(root, tarPath)}`);
console.log(`  ${relative(root, join(releaseDir, "RELEASE_NOTES.md"))}`);
