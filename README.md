<div align="center">

<img src="public/favicon.svg" alt="Meshwick logo" width="72" height="72" />

# Meshwick3D

### An AI-native 3D asset studio for the browser.

Block out, sculpt, rig, animate, validate, and export game-ready meshes — by hand, or through **83 MCP tools** that let an AI agent drive the same scene.

[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=111111)](https://react.dev/)
[![Three.js](https://img.shields.io/badge/Three.js-r186-000000?logo=three.js&logoColor=white)](https://threejs.org/)
[![MCP](https://img.shields.io/badge/MCP-streamable_HTTP-6B4FBB)](https://modelcontextprotocol.io/)
[![Tests](https://img.shields.io/badge/tests-295_passing-2EA043)](#quality)

[Features](#what-ships) · [Architecture](#architecture) · [MCP quick start](#mcp-quick-start) · [Run locally](#run-locally) · [Roadmap](ROADMAP.md)

</div>

---

Meshwick is a browser-based 3D blockout and asset studio built around a single, validated scene document. A human can work in the React/Three.js editor while an AI agent works through MCP — both use the same geometry, material, rigging, and export tools.

It is not a wrapper around a hosted 3D generator. The modeling, CSG, validation, rigging, animation, LOD, and export pipeline are implemented in the project.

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
| **Quality** | Typecheck, ESLint, **236** Node tests, **59** TypeScript tests, production build |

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
| **Assets** | Browser-local prefab library, reusable groups, saved projects, scene import/export |
| **LODs** | Auto-decimated or hand-built detail sets with distance switching and an `MSFT_lod` GLB chain |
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

### A complete asset path

Procedural source meshes can be sculpted in place, automatically weighted to a generated armature, posed and keyed, combined into LOD sets, and exported as a skinned GLB. The same pipeline backs OBJ/STL export and the browser's prefab library.

![Meshwick contract check passing on a custom mesh, with minimum-wall validation](docs/images/check.png)

<p align="center"><em>The Check panel running a 100 mm minimum-wall contract on a custom mesh alongside topology and triangle-budget checks.</em></p>

## Architecture

```mermaid
flowchart LR
    Agent["AI agent<br/>Claude · Cursor · custom"] -->|"MCP JSON-RPC"| API["/api/mcp"]
    Human["Human in browser"] --> UI["React + Three.js studio"]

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

Client configuration keys vary by host; the endpoint is the stable part. Every tool is namespaced `meshwick_*`, carries MCP `readOnlyHint` / `destructiveHint` / `idempotentHint` annotations so hosts can decide when to ask before running it, and publishes a schema that strict function-calling clients accept.

### Security and hosting notes

- **Origin protection.** When the server is reached directly on `localhost`, a LAN IP, or a `.local` name, browser requests from other origins are refused with 403, so a web page you visit cannot list or delete your local projects. Non-browser MCP clients (no `Origin` header), the studio itself, and other `localhost` tools such as MCP Inspector are unaffected. Proxied and publicly hosted deployments keep the open behaviour. Set `MESHWICK_ALLOWED_ORIGINS` to a comma-separated list of origins to allow more, or to `*` to turn the check off.
- **Session ids are secrets.** Anyone who has a session id (or a `?session=` join link) can read and edit that live scene. Ids are 128-bit random values; treat join links like passwords.
- **Sessions live in server memory** (30-minute idle expiry, 60 sessions). That fits `npm run dev` and any long-running Node host. On serverless hosts such as Vercel, consecutive requests can land on different instances, so live sync and screenshots are unreliable there; pass `scene` on each call to stay stateless (`structuredContent.scene` is the next document). An agent whose session has expired is told so in the first reply.
- **Projects** are stored in `.meshwick/` locally (writes are serialized and a damaged store is moved aside as `projects.json.corrupt-*` rather than overwritten) or in PostgreSQL when `DATABASE_URL` is set. There is no per-user auth on the project store.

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

## Quality

| Check | Result |
|---|---|
| `npm run typecheck` | Passes |
| `npm run lint` | Passes |
| `npm run test:meshwick` (Node suites) | **236 / 236** |
| `npm run test:meshwick` (TypeScript suites) | **59 / 59** |
| `npm run build` | Passes, including the WASM bundle |

The test suites cover geometry operations, generators, rigging, export-adjacent transforms, collision, exact CSG volumes, contract checks, and the MCP layer itself: protocol compliance, malformed input, live-sync revisions, Origin protection, and project-store safety.

`npm test` additionally runs the Grok App Builder platform tests, which expect the gitignored `.grok/` directory and fail on a plain clone. Use `npm run test:meshwick` for the Meshwick suites.

## Run locally

**Requirements:** Node.js 22+ and npm.

```bash
git clone https://github.com/OmarTools/Meshwick3D.git
cd Meshwick3D
npm ci
npm run dev
```

Open **http://localhost:8080**. Core modeling works locally
 without API keys. The optional “Forge with Grok” flow uses the configured MCP endpoint.

For a PostgreSQL-backed project store instead of the local `.meshwick` store, set `DATABASE_URL` before starting.

```bash
npm test
npm run typecheck
npm run build
```

## Repository map

```text
src/components/meshwick/   React studio, viewport, inspector, panels
src/lib/meshwick/          scene model, geometry, rigging, MCP, checks
src/routes/            TanStack Start routes and the MCP endpoint
scripts/               Node test suites and project tooling
migrations/            PostgreSQL schema
docs/images/      README captures from the running app
```

## Roadmap

Shipped and queued work is tracked in [ROADMAP.md](ROADMAP.md). The project is intentionally local-first: the browser studio and MCP surface are useful without a hosted account, with server persistence as an optional upgrade.

---

<div align="center">

Built by **[Omar](https://github.com/OmarTools)** · [GitHub repository](https://github.com/OmarTools/Meshwick3D)

</div>
