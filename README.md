<div align="center">

<img src="public/favicon.svg" alt="Meshwick logo" width="72" height="72" />

# Meshwick3D

### An AI-native 3D asset studio for the browser.

Block out, sculpt, rig, animate, validate, and export game-ready meshes — by hand, or through **83 MCP tools** that let an AI agent drive the same scene.

[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=111111)](https://react.dev/)
[![Three.js](https://img.shields.io/badge/Three.js-r186-000000?logo=three.js&logoColor=white)](https://threejs.org/)
[![MCP](https://img.shields.io/badge/MCP-streamable_HTTP-6B4FBB)](https://modelcontextprotocol.io/)
[![Tests](https://img.shields.io/badge/tests-284_passing-2EA043)](#quality)
[![CI](https://github.com/OmarTools/Meshwick3D/actions/workflows/ci.yml/badge.svg)](https://github.com/OmarTools/Meshwick3D/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/OmarTools/Meshwick3D)](https://github.com/OmarTools/Meshwick3D/releases/latest)
[![License](https://img.shields.io/badge/license-Apache--2.0-8A2BE2)](LICENSE)

[Quick start](#quick-start) · [Features](#what-ships) · [Architecture](#architecture) · [Field notes](#field-notes) · [MCP quick start](#mcp-quick-start) · [Run locally](#run-locally) · [What's next](#whats-next) · [Roadmap](ROADMAP.md)

</div>

---

Meshwick is a browser-based 3D blockout and asset studio built around a single, validated scene document. A human can work in the React/Three.js editor while an AI agent works through MCP — both use the same geometry, material, rigging, and export tools.

It is not a wrapper around a hosted 3D generator. The modeling, CSG, validation, rigging, animation, LOD, and export pipeline are implemented in the project.

## Quick start

The fastest way to run Meshwick is a release download. You need Node.js 22 or newer ([nodejs.org](https://nodejs.org/)).

1. Download the latest release from [Releases](https://github.com/OmarTools/Meshwick3D/releases/latest) and unpack it.
   - **Windows:** `meshwick-*-windows.zip`, then double-click `Start Meshwick.cmd`.
   - **Linux and macOS:** `meshwick-*-unix.tar.gz`, then run `./start-meshwick.sh`.
2. The launcher starts the server and opens the studio at **http://127.0.0.1:8080** (or the next free port, which it prints). Keep its window open while you use Meshwick.
3. Connect your AI agent over MCP. Most clients (Cursor, VS Code, Codex and others) accept a URL; add this to the client's MCP config:

   ```json
   {
     "mcpServers": {
       "meshwick": { "url": "http://127.0.0.1:8080/api/mcp" }
     }
   }
   ```

   Clients that only start a command over stdio (Claude Desktop, for example) use the bridge in the release folder instead:

   ```json
   {
     "mcpServers": {
       "meshwick": {
         "command": "node",
         "args": ["C:/path/to/meshwick-mcp.mjs", "http://127.0.0.1:8080/api/mcp"]
       }
     }
   }
   ```

   In the studio, open the Forge panel → **Wire** → **Copy config** to copy a config that also joins the scene open in your browser, so the agent edits the scene you see. If the launcher picked another port, use that port in the URL.
4. Ask the agent to build something, for example: *"Use `meshwick_compose` to build a lantern, then run `meshwick_check` and `meshwick_screenshot`."*

Full details are below in [Run from a release](#run-from-a-release) and [MCP quick start](#mcp-quick-start).

![Meshwick studio showing the Temple Gate procedural layout, inspector, outliner, and viewport](docs/images/studio.png)

<p align="center"><em>Temple Gate procedural layout in the studio. The Inspector exposes transforms, materials, rigging, sculpt verbs, and mesh checks.</em></p>

## At a glance

| Dimension | Detail |
|---|---|
| **Product** | Browser 3D asset studio and AI-agent tool surface |
| **Interfaces** | React/Three.js editor + streamable-HTTP MCP server |
| **Geometry** | Custom procedural mesh pipeline + Manifold-3D WASM for exact CSG |
| **Exports** | GLB (including skinning and LOD), OBJ, STL, scene JSON |
| **Storage** | Browser autosave, local project store, optional PostgreSQL |
| **Models** | Any OpenAI-compatible endpoint or Anthropic, configured server-side |
| **Licence** | Apache-2.0 — commercial use and forks allowed, notices kept, name reserved |
| **Quality** | Typecheck, ESLint, **284** Node tests, production build |

## What ships

| Area | Capability |
|---|---|
| **Modeling** | Primitives, kits, lathes, extrusions, a draggable CAD profile sketch (points, holes, depth, bevel, segments), low-poly generators, gears (spur, bevel, rack), interlocking chain loops and swept ropes, SDF trees with Surface Nets or dual contouring, image-to-3D, procedural scatter/path tools |
| **Sculpting** | In-place subdivide, smooth, inflate, bend, taper, twist, spherify, crumple, melt (with optional resolidify), hammer (with shard spray), solidify, and PNG alpha-mask pinning |
| **Image to 3D** | Ten silhouette modes, including balloon inflation with seam crinkles and a welded membrane rim, plus five ready-made PNG presets |
| **Rigging** | Auto-weighted 2–12 bone chains on built-in and imported meshes, humanoid and quadruped templates, pose presets, weight heatmap, joint-gap caps, skinned GLB export |
| **Animation** | Transform and material keyframes, timeline playback, glTF animation export |
| **Look development** | PBR materials, procedural textures, game shaders, emissive/opacity controls, texture baking, photo-to-PBR conversion, clay/normal/UV/wireframe diagnostics and rig pose sheets |
| **Exact CSG** | Volume-correct union, difference, and intersection through a lazily loaded Manifold kernel, with a BSP fallback |
| **Mesh contracts** | Topology, watertightness, triangle budget, ground contact, size tolerance, minimum wall, genus, and component count, with one-click repair, silhouette scoring, and assembly QA in the editor |
| **Assets** | Browser-local prefab library, reusable groups, saved projects, scene import/export, and scene permalinks (the whole scene compressed into a URL) |
| **LODs** | Auto-decimated or hand-built detail sets with distance switching and an `MSFT_lod` GLB chain |
| **Forge** | Natural-language scene plans from an OpenAI-compatible or Anthropic model, with a deterministic pattern planner when no key is configured |
| **Agent access** | 83 typed MCP tools, resource URIs, prompt templates, live scene sync, viewport screenshots and turntables |

## Engineering highlights

### One scene, two authors

The browser editor and MCP server are not separate implementations. Both dispatch into the same tool layer, so an agent's edit is a normal scene mutation: validated, undoable, and immediately visible in the open studio. MCP calls can carry a scene, or join a browser session for live collaboration.

### Exact CSG in the browser

Manifold compiles to WebAssembly and is loaded only when an exact boolean is requested. Generated meshes often contain duplicated seam vertices, so inputs are welded by quantized position before conversion. Open or non-manifold inputs are rejected with a clear error instead of silently producing broken geometry. `engine: "auto"` falls back to the existing BSP path when the kernel cannot accept a mesh.

### Checks, not just statistics

The contract engine is pure TypeScript, with no dependency on the renderer or CSG kernel. It evaluates blocking topology issues, optional watertightness, triangle budget, ground contact, axis size tolerance, and minimum wall thickness from 48 axis-aligned rays. Genus is derived from the Euler characteristic and is reported only for closed surfaces. A failed contract returns an inspectable report rather than a tool error.

### Studio coverage, not just agent coverage

Every capability an agent can reach has a control a human can use, and the panels report the same data the tools return. The Check panel shows the full contract report with vertex, area, component and genus stats, lists validation issues, and runs repair and silhouette scoring in place. Multi-selection adds assembly QA for floating parts, overlaps and below-ground parts. The Rig panel fills joint gaps without leaving the timeline, the Inspector converts a photo into a PBR map set, and the generator shelf covers gear, rack, chain and rope in one click.

### Models are a configuration, not a dependency

Forge asks one question — "build_scene" — so the transport is the only provider-specific code. OpenAI-compatible endpoints (OpenAI, Azure-style gateways, OpenRouter, Groq, Together, vLLM, LM Studio, Ollama's OpenAI shim) use chat completions with a function call; Anthropic uses messages with native tool use. Both paths return the same operation list, which goes through the same validator as a hand-built scene. Without a key the studio falls back to the deterministic pattern planner instead of failing.

### A complete asset path

Procedural source meshes can be sculpted in place, automatically weighted to a generated armature, posed and keyed, combined into LOD sets, and exported as a skinned GLB. The same pipeline backs OBJ/STL export and the browser's prefab library.

![Meshwick contract check passing on a custom mesh, with minimum-wall validation](docs/images/check.png)

<p align="center"><em>The Check panel running a 100 mm minimum-wall contract on a custom mesh alongside topology and triangle-budget checks.</em></p>

## Field notes

A few properties of this pipeline were measured rather than assumed. Every number below comes from `scripts/meshwick-sdf-bench.mjs` on Node 24.13.1, Windows x64, single process, median of five runs; re-run it on your machine before quoting it.

### Surface Nets resolution costs more than it buys

**Question.** How much accuracy does an SDF resolution step actually add, and what does it cost?

**Method.** Mesh one unit sphere (`meshwick_sdf`, radius 1 m) at resolutions 10–22, then run the contract engine on the result with watertightness enabled. Volume comes from the divergence theorem; the reference is the closed form 4/3·π·r³ = 4.1888 m³.

| Resolution | Triangles | Volume (m³) | Volume error | Min wall (m) | Contract check |
|---:|---:|---:|---:|---:|---:|
| 10 | 960 | 4.0024 | −4.45% | 1.161 | 6.6 ms |
| 12 | 1,344 | 4.0581 | −3.12% | 1.186 | 7.7 ms |
| 14 | 1,872 | 4.0924 | −2.30% | 1.171 | 7.0 ms |
| 16 | 2,496 | 4.1148 | −1.77% | 1.177 | 10.0 ms |
| 18 | 3,072 | 4.1304 | −1.39% | 1.175 | 12.8 ms |
| 20 | 3,792 | 4.1414 | −1.13% | 1.175 | 16.2 ms |
| 22 | 4,608 | 4.1494 | −0.94% | 1.181 | 19.2 ms |

**What it shows.** Every resolution passes the contract with zero validation issues, so resolution is an accuracy knob, not a correctness one. The error is systematically negative — Surface Nets places the surface just inside the field — and it falls slowly: 4.8× the triangles buys 3.5 points of volume error, and the last step from 18 to 22 costs 50% more geometry for 0.45 points. 18³ is the knee; 14–18 keeps the same watertight result at 40–65% of the triangles.

### Minimum wall is a sample, not a distance field

`measureMinWall` fires a 4×4 grid of axis-aligned rays on each axis (48 rays) and measures the shortest entry-to-exit gap. It is honest about what that means: a wall thinner than the ray spacing, angled away from all three axes, can be missed. A failing contract is trustworthy — the measured wall really is under tolerance — while a passing one means "not contradicted by 48 samples", which is why the report exposes the measured value instead of a boolean.

### Genus needs a closed surface

Genus is computed from the Euler characteristic, so it is only reported when the mesh is watertight; an open mesh gets `null` rather than a number that would be wrong. The same rule keeps a repaired mesh honest: welding can close a seam or open a hole, and the genus line moves accordingly.

### The triangle budget binds before the kernel does

Exact booleans are not free: a union of two 9k-triangle spheres produces 22,496 triangles and is refused with `over the lowpoly budget; decimate the inputs first` rather than silently shipping a mesh no game would draw. The BSP fallback has its own split budget and bails with `split too deep` on inputs it cannot resolve, which is why `engine: "auto"` treats the exact result as primary and the BSP result as a fallback, not an equivalent.

**Limitations.** Timings are one machine, one process, JavaScript's `performance.now()` — indicative of scaling, not a browser benchmark. Volume is measured on closed meshes only.

```mermaid
flowchart LR
    Edit["Edit, generate, or import"] --> Mesh["Mesh<br/>kits · low-poly · sculpt · SDF"]
    Mesh --> Contract{"Contract<br/>topology · watertight<br/>budget · wall"}
    Contract -->|"pass"| Export["Export<br/>GLB · OBJ · STL"]
    Contract -->|"issues"| Repair["Repair<br/>weld · re-wind · fill holes"]
    Repair --> Contract
```

## Architecture

```mermaid
flowchart LR
    Agent["AI agent<br/>Claude · Cursor · custom"] -->|"MCP JSON-RPC"| API["/api/mcp"]
    Human["Human in browser"] --> UI["React + Three.js studio"]
    Forge["Forge planner<br/>OpenAI-compatible or Anthropic"] --> Tools

    API --> Tools["83 typed scene tools"]
    UI --> Tools

    Tools --> Geo["Geometry pipeline<br/>kits · low-poly · sculpt"]
    Tools --> CSG["Manifold WASM<br/>exact CSG"]
    Tools --> Checks["Contract engine<br/>topology · walls · genus"]

    Geo --> Scene[("Validated scene document")]
    CSG --> Scene
    Checks --> Report["Pass / fail report"]

    Scene --> Export["GLB · OBJ · STL"]
    Scene <--> Store[("Autosave · project store")]
```

| Layer | Main code |
|---|---|
| Editor and panels | `src/components/meshwick/Studio.tsx`, `Viewport.tsx` |
| Scene model and sanitization | `src/lib/meshwick/types.ts` |
| Tool dispatcher | `src/lib/meshwick/ops.ts` |
| Tool schemas and instructions | `src/lib/meshwick/catalog.ts` |
| MCP transport and sessions | `src/lib/meshwick/mcp.ts`, `src/routes/api/mcp.ts` |
| Exact CSG | `src/lib/meshwick/manifold.ts` |
| Contract checks | `src/lib/meshwick/check.ts`, `diagnostics.ts` |
| Rigging, animation, LOD | `src/lib/meshwick/rigging.ts`, `animation.ts`, `decimate.ts`, `ops.ts` |
| LLM transport for Forge | `src/lib/meshwick/ai.ts`, `plan-asset.ts` |
| Persistence | `src/lib/meshwick/projects.server.ts`, `migrations/` |

Existing projects in the old `.kiln` data directory or autosave key are still loaded through legacy fallbacks.

## MCP quick start

Start the app, then point an MCP client at the streamable-HTTP endpoint:

```json
{
  "mcpServers": {
    "meshwick": {
      "url": "http://localhost:8080/api/mcp"
    }
  }
}
```

Client configuration keys vary by host; the endpoint is the stable part. The full tool list is generated from the catalog: [docs/tools.md](docs/tools.md) for people and [docs/tools.schema.json](docs/tools.schema.json) for clients, both written by `npm run docs:tools`. Every tool is namespaced `meshwick_*`, carries MCP `readOnlyHint` / `destructiveHint` / `idempotentHint` annotations so hosts can decide when to ask before running it, and publishes a schema that strict function-calling clients accept.

### Security and hosting notes

- **Origin protection.** When the server is reached directly on `localhost`, a LAN IP, or a `.local` name, browser requests from other origins are refused with 403, so a web page you visit cannot list or delete your local projects. Non-browser MCP clients (no `Origin` header), the studio itself, and other `localhost` tools such as MCP Inspector are unaffected. Proxied and publicly hosted deployments keep the open behaviour. Set `MESHWICK_ALLOWED_ORIGINS` to a comma-separated list of origins to allow more, or to `*` to turn the check off.
- **Session ids are secrets.** Anyone who has a session id (or a `?session=` join link) can read and edit that live scene. Ids are 128-bit random values; treat join links like passwords.
- **Sessions live in server memory** (30-minute idle expiry, 60 sessions). That fits `npm run dev` and any long-running Node host. On serverless hosts such as Vercel, consecutive requests can land on different instances, so live sync and screenshots are unreliable there; pass `scene` on each call to stay stateless (`structuredContent.scene` is the next document). An agent whose session has expired is told so in the first reply.
- **Projects** are stored in `.meshwick/` locally (writes are serialized and a damaged store is moved aside as `projects.json.corrupt-*` rather than overwritten) or in PostgreSQL when `DATABASE_URL` is set. There is no per-user auth on the project store.
- **Traces** land in `.meshwick/traces/*.jsonl` and hold the exact arguments of each recorded call, so treat them like a log file. File names are hashes of the session id, so a trace never carries a live session token. `MESHWICK_TRACES=0` switches recording off.

Useful entry points:

```text
meshwick_compose       build a scene from a layout recipe or brief
meshwick_set_profile   sketch a lathe silhouette or extruded outline
meshwick_texture_lab   export and apply PBR albedo, normal, and metal-rough maps
meshwick_material_from_image  turn a photo into a tileable PBR map set
meshwick_repair        weld, re-wind, and close a broken mesh
meshwick_snap_face     seat a node flush to a face or the ground
meshwick_assembly_qa   floating parts, overlaps, and per-part bounds
meshwick_check         run topology, budget, and wall contracts
meshwick_boolean       exact union / difference / intersection
meshwick_rig           create an auto-weighted armature
meshwick_screenshot    capture the live viewport for visual review
```

A typical agent loop:

1. Build or edit with `meshwick_compose` and the individual modeling tools.
2. Validate with `meshwick_check` before export.
3. Review visually with `meshwick_screenshot`.
4. Save the project or export GLB/OBJ/STL.

### stdio clients

Clients that only speak stdio bridge to the same endpoint, with no server of their own to run:

```json
{
  "mcpServers": {
    "meshwick": {
      "command": "node",
      "args": ["/path/to/Meshwick3D/bin/meshwick-mcp.mjs", "http://localhost:8080/api/mcp"]
    }
  }
}
```

In a release download this bridge is the top-level `meshwick-mcp.mjs`. In the studio, the Forge panel → **Wire** → **Copy config** button copies a config whose URL carries the open browser session, so the agent edits the same live scene.

`bin/meshwick-mcp.mjs` reads newline-delimited JSON-RPC on stdin, forwards each message to `MESHWICK_URL` (or the argument), and keeps the `mcp-session-id` the server issues so the whole conversation stays in one scene. It imports nothing from the app and needs only Node.

### Session traces

Every `tools/call` that reaches the scene layer is appended to `.meshwick/traces/<session hash>-<date>.jsonl`: the tool, its exact arguments, status, duration, and summary. `npm run traces` reads them back.

```bash
npm run traces -- list                            # files, sizes, newest first
npm run traces -- show <file>                     # calls, errors, the tools used
npm run traces -- replay <file> --out scene.json  # re-run the session on a server
```

Replay is stateless: each response's scene becomes the input of the next call, so a trace recorded against a live studio reproduces the same scene chain anywhere. Failed calls stay in the trace, because reproducing the failure is the point. Viewport captures (`meshwick_screenshot`, `meshwick_turntable`) and project-store calls are not traced — they are not part of the scene chain. Set `MESHWICK_TRACES=0` to turn recording off; each file stops growing at 4 MB.

## Forge configuration

The Forge panel turns a brief into a scene plan. It reads the model settings from the server environment only; nothing is exposed to the browser.

```bash
# OpenAI or anything speaking the same API
OPENAI_API_KEY=sk-...
OPENAI_MODEL=gpt-4.1-mini
# OPENAI_BASE_URL=http://127.0.0.1:11434/v1   # Ollama, LM Studio, vLLM, OpenRouter, Groq, …

# …or Anthropic
ANTHROPIC_API_KEY=sk-ant-...
ANTHROPIC_MODEL=claude-sonnet-4-5
```

Precedence and overrides:

| Variable | Effect |
|---|---|
| `AI_PROVIDER` | `openai` or `anthropic`; otherwise the first configured key wins (`ANTHROPIC_API_KEY`, then `OPENAI_API_KEY`) |
| `AI_MODEL`, `AI_BASE_URL` | Provider-neutral overrides |
| `OPENAI_MODEL`, `OPENAI_BASE_URL` | Model and endpoint for the OpenAI-compatible path |
| `ANTHROPIC_MODEL`, `ANTHROPIC_BASE_URL` | Model and endpoint for the Anthropic path |
| `MESHWICK_FORGE_KEYLESS` | `1`, `true`, `yes` or `on` ignores every key and uses the pattern planner |

With no key set the panel uses its deterministic pattern planner and says so; the studio stays fully usable. `MESHWICK_FORGE_KEYLESS=1` makes that a configuration fact rather than luck, and it wins over any key that happens to be in the environment — which is how a public instance should run. A visitor then cannot spend the owner's credits, because there is nothing to spend. This repository's hosted instance is keyless: Forge there is the pattern planner, and every other tool works without it.

Plans are checked against the tool catalog before anything runs: an unknown tool, a missing required argument, or a value outside a tool's enum is refused. A refused plan is sent back to the model once with the validator's exact complaints, and only the corrected answer reaches the scene, so Forge reports `repaired` when that round was needed.

## Quality

| Check | Result |
|---|---|
| `npm run typecheck` | Passes |
| `npm run lint` | Passes |
| `npm test` | **284 / 284** |
| `npm run build` | Passes, including the WASM bundle |

The test suites cover geometry operations, generators, rigging, export-adjacent transforms, collision, exact CSG volumes, contract checks, the LLM transport, and the MCP layer itself: protocol compliance, malformed input, live-sync revisions, Origin protection, and project-store safety.

GitHub Actions runs the typecheck, lint, test suite and build on every push and pull request, on Node 22 and 24 (`.github/workflows/ci.yml`), so these results are re-derived rather than remembered. The release workflow (`.github/workflows/release.yml`) runs the same checks, builds the standalone server, smoke-tests both release archives over HTTP and MCP, and attaches them to the GitHub release.

## What's next

Ranked by value per unit of work, not by novelty. Checked items are in the
repository, so the list doubles as a record of what changed.

- [x] **CI on every push** — typecheck, lint, tests and the Nitro build run in
      GitHub Actions on Node 22 and 24; the suite no longer depends on someone
      remembering to run it.
- [x] **Release downloads** — a `v*` tag builds the standalone Node server in
      GitHub Actions, copies the runtime PGLite and Manifold WASM assets Nitro
      does not trace, smoke-tests the packaged server over MCP (exact boolean,
      project save) on both archives, and attaches a Windows zip and a Unix
      tar.gz to the GitHub release. Unpack and run one launcher instead of
      `git clone`, `npm ci` and `npm run dev`; Node 22+ is still required.
- [x] **CSG volume checks** — unions, intersections and differences are asserted
      against closed-form volumes in `scripts/meshwick-boolean.test.mjs`, and
      `meshwick_boolean` names the kernel it used (`manifold` or `BSP fallback`).
- [x] **Keyless public instances** — the policy is settled as keyless:
      `MESHWICK_FORGE_KEYLESS=1` beats any configured key, so a hosted copy runs
      Forge on the pattern planner and there is no wallet behind the endpoint. A
      keyed public instance is a different product and would still need per-IP
      limits, a daily cap and token accounting first.
- [ ] **A public demo in the About field** — `/api/mcp` is already streamable
      HTTP, so one hosted instance would serve both the studio and MCP clients.
      The policy question is answered; what is left is picking a host.
- [x] **A Forge repair round** — a rejected plan goes back to the model once
      with the validator's exact complaints (unknown tool, missing required
      argument, value outside an enum), and the response reports `attempts` and
      `repaired` so the retry is visible in the status line.
- [ ] **Measure the repair pass rate** — run a fixed brief corpus with and
      without the retry and publish the delta beside the field notes. Needs a
      model key, so it cannot be measured from a keyless checkout.
- [x] **Session traces and replay** — each scene tool call is appended to
      `.meshwick/traces/` with its exact arguments (session id as a hash, 4 MB per
      file), and `npm run traces -- list | show | replay` re-runs a recorded
      session statelessly, carrying each scene forward into the next call. An
      agent bug report is now a fixture instead of a description.
- [x] **Autosave and WebGL context recovery** — the scene already mirrored to
      `localStorage` and to the server autosave, which covers a reload. A lost GPU
      context now cancels the event so the browser may restore it, shows a
      restoring notice over the stage, and rebuilds the canvas, instead of
      leaving a black rectangle over unsaved work.
- [x] **Scene permalinks** — Export → Copy scene link deflates the scene into
      `#scene=`, and opening that URL loads it ahead of the autosave. Links are
      capped at 120 KB, so a scene carrying embedded models or textures says so
      instead of producing a URL nobody can paste.
- [ ] **glTF validation and compression numbers** — run the Khronos validator
      over export fixtures and report meshopt/Draco sizes, turning
      "game-ready" into a measured claim like the mesher table.
- [ ] **A golden-scene corpus** — snapshot stats and scene JSON per tool so
      geometry drift shows up as a diff in CI rather than a user report.
- [x] **Tool docs and schemas from the catalog** — `npm run docs:tools` renders
      `docs/tools.md` and `docs/tools.schema.json` from the 83 catalog entries, and
      a test fails when either file drifts from the catalog.
- [x] **A stdio bridge** — `bin/meshwick-mcp.mjs` forwards newline-delimited
      JSON-RPC to the HTTP endpoint and keeps the session the server issues, so
      stdio-only hosts reach the same 83 tools. It runs on plain Node; the `bin`
      entry is what `npx meshwick-mcp` would use once the package is published.
- [x] **Licence and citation** — Apache-2.0 in `LICENSE` with the licence field
      in `package.json`, and a `CITATION.cff` so the field notes are citable.
- [x] **Line endings** — `.gitattributes` pins LF and marks binaries, so commits
      stop reporting CRLF churn.

## Run from a release

If you only want to use Meshwick, skip the clone and install steps. Download the latest release from [Releases](https://github.com/OmarTools/Meshwick3D/releases/latest), unpack it, and start it:

- **Windows:** double-click `Start Meshwick.cmd`.
- **Linux and macOS:** run `./start-meshwick.sh` (or `node start.mjs`).

The launcher starts the server, waits until it answers, opens the studio at **http://127.0.0.1:8080** (or the next free port), and prints the MCP endpoint. It needs Node.js 22 or newer on the machine; nothing else is installed. Projects and traces stay in `.meshwick` inside the unpacked directory. The archive contains the studio, the MCP server, the stdio bridge and all 83 tools, but not the test suites or the measurement scripts.

## Run locally

**Requirements:** Node.js 22+ and npm.

```bash
git clone https://github.com/OmarTools/Meshwick3D.git
cd Meshwick3D
npm ci
npm run dev
```

Open **http://localhost:8080**. Core modeling works locally without API keys; Forge uses a model only if one is configured (see [Forge configuration](#forge-configuration)).

For a PostgreSQL-backed project store instead of the local `.meshwick` store, set `DATABASE_URL` before starting. Migrations in `migrations/` are applied automatically on first query, or explicitly with `npm run db:migrate`.

```bash
npm test
npm run typecheck
npm run build
```

## Licence

Apache-2.0 — see [LICENSE](LICENSE). In plain terms: use it, modify it, ship it inside a commercial product and sell around it, provided you keep the copyright and licence notices, state which files you changed, and pass the licence on. Section 3 adds an explicit patent grant, and warranty and liability are disclaimed.

What the licence does not do is grant trademark rights: under section 6 the Meshwick name and logo stay with the project, so a fork or a paid derivative should ship under its own name and icon.

If you build on the measurements in [Field notes](#field-notes), [CITATION.cff](CITATION.cff) gives a citable entry for the repository.

## Repository map

```text
src/components/meshwick/   React studio, viewport, inspector, panels
src/lib/meshwick/          scene model, geometry, rigging, MCP, checks, Forge
src/routes/                TanStack Start routes and the MCP endpoint
scripts/                   Node test suites, trace CLI, docs generator and release packaging
packaging/                 release launchers and the end-user README.txt, packed by scripts/make-release.mjs
bin/                       stdio MCP bridge (plain Node, no imports from the app)
migrations/                PostgreSQL schema
docs/images/               README captures from the running app
docs/tools.md              generated tool reference (npm run docs:tools)
```

## Roadmap

Shipped and queued work is tracked in [ROADMAP.md](ROADMAP.md). The project is intentionally local-first: the browser studio and MCP surface are useful without a hosted account, with server persistence as an optional upgrade.

---

<div align="center">

Built by **[Omar](https://github.com/OmarTools)** · [GitHub repository](https://github.com/OmarTools/Meshwick3D)

</div>
