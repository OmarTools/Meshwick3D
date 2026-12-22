# Meshwick roadmap

Tracked implementation list for the studio. Shipped items are usable in the app;
queued items are the remaining planned slices.

## Shipped

- [x] Primitive, kit, low-poly, lathe, and extrude libraries
- [x] Scene tree, nested groups, pivots, transforms, materials, shaders, lights
- [x] Nested groups: child assemblies in the Outliner, subtree transforms/delete/ungroup, prefab parent remapping
- [x] Local scene autosave, named projects, undo/redo
- [x] GLB / OBJ / STL export, GLB / OBJ import, selection export
- [x] Image albedo textures with UV tiling, offset, and rotation
- [x] Local prefab asset library (IndexedDB) with save selection/scene, add, delete
- [x] MCP asset tools: `meshwick_list_assets`, `meshwick_save_asset`, `meshwick_add_asset`, `meshwick_delete_asset`
- [x] Dedicated `/api/assets` session sync so prefabs do not inflate the scene pull
- [x] Per-part material slots on imported models with per-slot overrides and GLB material export
- [x] **Animation** — transform and material keyframes, inspector timeline,
      viewport playback, `meshwick_animate`, and transform animation in GLB export
- [x] **LODs** — named detail levels, automatic distance switching in the
      viewport, and MSFT_lod GLB export of the LOD set
- [x] **Texture baking** — bake the current procedural material and studio
      lighting into an image albedo with one Inspector action
- [x] **Rigging and skinning** — automatic bone chains, paintable per-vertex
      weights with a per-bone heatmap, pose mode, keyed bone animation, and
      skinned GLB export, on built-in meshes and imported GLB/OBJ models
- [x] **Characters** — procedural humanoid builder with 11 bones, vertex
      colours, and a Character shelf (`meshwick_add_character`)
- [x] **Sculpt verbs** — `meshwick_sculpt` with subdivide, smooth (Taubin),
      inflate, bend, taper, twist, spherify, crumple, melt, hammer, quadric
      decimation, solidify, and flatten
- [x] **Fracture** — `meshwick_cut` plane splits with capped halves, and
      `meshwick_shatter` with radial, slab, voronoi, and grid styles
- [x] **Debris** — shatter scatter (`spread`, `spin`) plus `settle` that tips
      shards onto the ground
- [x] **Preset editing** — sculpt and fracture edit low-poly presets in place by
      materialising their mesh back into the scene
- [x] **Explode and merge** — `meshwick_explode` splits by islands or faces and
      `meshwick_merge` welds meshes back together with their transforms baked in
- [x] **Generators** — `meshwick_gear` (spur, bevel, rack) and `meshwick_rope`
      (sagging, twisted swept tube)
- [x] **Scatter** — `meshwick_scatter` copies selected meshes across a disc with a
      repeatable seed, jittered yaw and scale, and a node-cap guard
- [x] **Path array** — `meshwick_path_array` spaces copies evenly along a polyline,
      smoothing corners and turning each copy to face the tangent
- [x] **Cloth drape** — `meshwick_drape` drops a mass-spring sheet onto a target and
      settles it over the surface and down to the floor
- [x] **Erosion** — `meshwick_erode` weathers terrain in place with talus relaxation
      and flow-accumulation channels
- [x] **Socket attach** — `meshwick_attach` bakes a prop into a rig bone at a sampled
      pose, with a bone-local offset and extra rotation
- [x] **Boolean CSG** — `meshwick_boolean` unites, cuts, and intersects two meshes in
      world space and replaces them with one result
- [x] **Collision proxies** — `meshwick_collision` derives a box, convex hull, or
      capsule from a mesh without touching the source
- [x] **Rule painting** — `meshwick_paint_rule` writes vertex colours from height,
      slope, noise, or seeded variation
- [x] **Silhouette check** — `meshwick_silhouette` scores width profiles at three
      angles and flags primitive-looking shapes
- [x] **Joint fill** — `meshwick_joint_fill` appends bone-pinned spheres at joints so
      rigid-weight gaps stay hidden through a pose
- [x] **Impostor bake** — `meshwick_bake_impostor` renders eight yaw views into a
      4x2 RGBA sprite sheet PNG, no viewport required
- [x] **Material library** — carbon fibre, brushed metal, sci-fi plating, and
      weathered metal procedural textures (alongside the existing 13)
- [x] **Primitives** — ring (flat annulus with `inner`) and dodecahedron
- [x] **Image to model** — `meshwick_png_3d` with a dependency-free PNG decoder,
      alpha cutting, erosion, cropping, and relief / flat / balloon / voxel /
      voxel-stack modes, plus a Library upload control
- [x] **Image-driven edits** — `meshwick_displace` pushes a mesh along normals or Y
      from a PNG height field, and `meshwick_palette` snaps vertex colours to a hex
      palette with optional dither; both keep vertex order, so rigs survive
- [x] **Transactional compose** — `meshwick_compose` commits all steps or none,
      returns created ids, and no longer leaks a partial batch into an MCP
      session
- [x] **stdio MCP bridge** — `bin/meshwick-mcp.mjs` forwards newline-delimited
      JSON-RPC to the HTTP endpoint and keeps the server's session, for hosts that
      cannot speak streamable HTTP
- [x] **Session traces** — scene tool calls are appended to
      `.meshwick/traces/*.jsonl` with their arguments, and
      `npm run traces -- list|show|replay` re-runs a recorded session statelessly
- [x] **Scene permalinks** — Export → Copy scene link deflates the scene into
      the URL hash and opening it loads the scene ahead of the autosave, with a
      120 KB cap so oversized scenes fail with an explanation
- [x] **Generated tool reference** — `npm run docs:tools` writes `docs/tools.md`
      and `docs/tools.schema.json` from the MCP catalog, and a test fails when
      either file drifts
- [x] **Studio parity** — the panels expose what the tools can do: the Check
      panel reports full mesh stats, validation issues, one-click repair and
      silhouette scoring; multi-selection runs assembly QA; the Rig panel fills
      joint gaps; the Inspector converts a photo into an albedo, normal and
      metal-rough set; and the generator shelf covers gear, rack, chain and rope

## Next

Ordered roughly by quality gained per unit of work. Sub-items are the details
worth remembering; source archives for the image work sit in
`~/Downloads/tools` (aethersculpt-3d, polyforge-3d).

### Atelier Foundry workflow pass

A separate React/Express modeler reviewed as a reference, not merged. Its useful
overlap is workflow: transactional batches, agent call history, CAD profile
drawing, face-level assembly checks, and texture-map export.

- [x] Atomic `meshwick_compose` — all steps commit together; any failed or
      invalid step restores the input scene; `replace` does not clear on an
      empty batch; successful calls return per-step notes and created node ids.
- [x] Agent activity log — record tool, bounded args, status, duration,
      summary, revisions, and a pre-call scene snapshot for mutating calls;
      `meshwick_activity` lists the log, `meshwick_revert_activity` restores a
      call, and the Wire pane shows the list with a Revert action. Snapshots
      are size-capped and evicted oldest-first, so no session retains 80 full
      scene clones or large embedded images.
- [x] CAD profile sketcher — the Inspector draws a selected lathe silhouette
      or extruded outline on a drag pad: points can be dragged, clicked in, and
      removed, extrudes get holes, depth, bevel, and curve segments, lathes get
      radial segments, and a reset returns to the preset. `meshwick_set_profile`
      exposes the same profile to MCP, either creating a lathe/extrude node from
      a sketch or updating one in place, and nodes keep `profile` through save,
      pull, bounds, triangle estimates, and GLB/scene export. The panel can also
      apply the current sketch as a new node.
- [x] Inspector geometry controls — expose the dimensions each primitive
      actually renders with (width/height/depth, radius, top/base radius,
      inner/tube, and capsule length) and add `meshwick_update_geometry` for
      in-place edits. Tessellation stays fixed per primitive for now.
- [x] Assembly QA — `meshwick_snap_face` seats a node flush to a named or
      nearest target face (or the ground) with an optional gap measured along
      the face normal and centres it on the face, keeping rotation and scale.
      Faces follow the target's rotation (local X/Y/Z), so a 45° prop seats
      against its real oriented face plane instead of a world AABB. `meshwick_assembly_qa` reports
      per-part world bounds, size, triangles, contacts, floating parts,
      below-ground parts, and overlapping pairs with penetration depth. Contact
      and overlap use a fitted oriented box per node and a 15-axis SAT, so a
      rotated plank can pass beside a box whose AABB it clips. The scene summary
      now lists each node's world size and triangle count.
- [x] Texture Lab — `meshwick_texture_lab` bakes a matching albedo,
      tangent-space normal (Sobel over the same tileable height field), and
      packed metallic-roughness (R occlusion, G roughness, B metalness) PNG set
      without a canvas. Pattern, size, seed, bump, colour, roughness, and
      metalness are controllable; one flag applies the albedo to a node and another
      the normal and metal-rough slots. The Inspector shows the three maps with
      PNG downloads, Use all maps / Albedo only actions, and map removal.
- [x] PBR map slots — materials carry normal and packed metallic-roughness
      data URLs beside the albedo image. The viewport samples normalMap and the
      packed roughnessMap/metalnessMap (handing the scalar values to the map), GLB
      export keeps them, and Texture Lab can apply the whole set in one action.
- [x] Asset thumbnails — saving a prefab from the Library panel captures the
      live viewport as a 160 px JPEG, capped at 48 KB and validated on sync so
      the local library budget holds. Cards show the preview, and
      meshwick_save_asset accepts the same bounded data URL.
- [x] Optional extras reviewed and skipped — a pixel texture painter would
      duplicate Texture Lab (albedo, normal, metal-rough) and the image import
      path for content better authored outside the studio; arbitrary-axis ring
      arrays are a narrow case next to Y rings and `meshwick_path_array`, and
      doing them correctly means quaternion orientation for every copy in a
      widely used tool; extra MCP prompts would restate the build → check →
      assembly QA → screenshot loop already in the server instructions and
      `prop_brief`. Skip Atelier's single-global-scene server, open CORS, and
      16/32-only pixel UI.

### Forge3D review — Tier 1 and 2

A second reference project (`~/Downloads/forge3d-mcpnew`, Python/NumPy) was
audited for capabilities Meshwick lacks. Architecture, transports, and features
already at parity are not ported; these are the additive slices.

- [x] **Photo to PBR** — `meshwick_material_from_image` centre-crops a PNG,
      cross-blends it into a tileable surface, de-lights it, and derives a
      tangent-space normal, cavity occlusion, and roughness from one high-passed
      height field. Returns albedo, normal, and packed metallic-roughness data
      URLs; `apply` writes all three existing material slots.
- [x] **Mesh repair** — `meshwick_repair` welds positions, drops degenerate,
      duplicate, and non-manifold faces, fixes winding and outward orientation,
      fills small boundary loops, and removes unreferenced vertices. It reports
      before/after topology and refuses a rigged node unless `dropRig` is set.
- [x] **Angle-crease normals** — lowpoly and character nodes take `shading`
      (`flat`, `smooth`, `creased`) and a `creaseAngle`. Per-corner normals are
      averaged from area-weighted face normals across coincident positions;
      creased keeps an edge hard when adjacent faces exceed the angle, so curved
      surfaces stay smooth while box edges stay crisp. The Inspector Shading
      panel and `meshwick_set_shading` expose it, the viewport and skinned
      characters render it, and GLB export carries the normals. Primitives keep
      Three's own normals.
- [x] **Humanoid and quadruped rig templates** — `meshwick_rig` takes
      `template: humanoid` (11 branched bones) or `quadruped` (12 bones, four
      legs) and fits proportions to the mesh's local bounds. Both reuse the
      automatic nearest-bone weights and the weight brush unchanged, and keep
      working through save, prefab, and GLB export. `meshwick_pose_preset` and
      Rig-panel buttons apply idle, walk, run, and wave rest poses to templates
      and the procedural character rig.
- [x] **Imported-model rigging** — `meshwick_rig` and the Inspector rig panel
      bind imported GLB/OBJ nodes. The imported hierarchy is flattened into one
      non-indexed geometry with a group per material slot, so per-slot overrides
      keep rendering on the skinned mesh. Positions stay in the node's local
      base-centred frame, so automatic nearest-bone weights, the weight brush,
      pose mode, and skinned GLB export work unchanged. Multi-part kits and planes
      stay excluded.
- [x] **UV projection and atlas packing** — poly meshes store optional
      per-corner UVs (`uvs`, two floats per index), so hard seams survive
      without splitting vertices. `meshwick_uv_project` and the Inspector panel
      offer box, planar, cylindrical, and spherical projection with a
      tiles-per-meter density, plus a six-chart normal atlas packed into a padded
      3×2 page for CSG and merged meshes. Vertex order is unchanged, so rigs and
      painted weights survive, and the existing Bake texture action renders the
      new UV layout to an albedo.
- [x] **Declarative SDF modeling** — `meshwick_sdf` evaluates a JSON tree of
      sphere/box/capsule/cylinder/torus primitives, min/max and smooth
      union/subtract/intersect, and round/shell/twist/bend/taper/displace/
      mirror/repeat modifiers, with position, rotation, and scale on every node.
      Surface Nets meshes the field into a smooth-shaded lowpoly node with
      gradient-corrected winding, watertight results, and the scene's existing
      paint/rig/UV/export paths. Trees are bounded to 48 nodes and depth 6;
      resolution is 8-40 and oversized triangle counts are rejected with a
      lower-resolution hint. Tests cover primitives, smooth booleans, every
      modifier, transforms, limits, and the scene tool.
- [x] **Optional dual-contouring mesher** — `meshwick_sdf` accepts
      `mesher: "dual_contouring"` for the same tree and resolution. Each
      surface cell places its vertex with a regularised QEF over the edge
      crossings' tangent planes, then clamps it to the cell, so box corners and
      hard creases stay sharp while flat areas behave like Surface Nets. The
      default remains `surface_nets`, and both backends share the same quad
      topology, winding check, caps, and watertight output.
- [x] **Editable texture recipes** — `meshwick_texture_recipe` evaluates a
      small node graph (noise, bricks, wood, weave, blend, warp, levels, blur,
      and ramp) into one tileable height field, then reuses Texture Lab's
      normal/ORM pipeline and a colour ramp for the albedo. Every Texture Lab
      pattern is available as a copyable preset tree, and the returned `recipe`
      can be resubmitted with one node changed. `apply` and `applyMaps` write the
      result onto a node's material slots, with the same image-size guards as
      Texture Lab.
- [x] **Diagnostic render modes and pose sheets** — the View menu swaps the
      live viewport to clay, normals, a tinted UV checker, or wireframe without
      touching scene materials, including skinned meshes. A selected rig can
      capture a pose sheet: four playhead frames with time labels, composed into
      one image beside the viewport.

### Image to model — `meshwick_png_3d`

The portable reference pipeline (no Gemini, all local JS): alpha threshold at
50 → optional N-pass edge erosion → height field from luminance, from
distance-to-silhouette (`pow(d, k) * thickness` gives the balloon), or from
marching-squares contours at 0.5 → `ExtrudeGeometry` with proportional bevel →
Taubin or volume-preserving Laplacian smoothing → `SimplifyModifier` decimation
→ `mergeVertices` → per-pixel cube emission with neighbour culling (voxel) or
stacked cubes (voxel-stack) → texture bleed and HSL brightness/saturation.
Its 14 modes collapse into about 8 behaviours: flat, smooth, bevel, balloon,
relief, voxel, voxel-stack, contour, lowpoly, times flags.

- [x] Decode PNG inside the ops layer with a pure-TS inflate, so it runs in
      both Node and the browser bundle without `node:zlib` or a dependency
- [x] `meshwick_png_3d` with `mode`, `size`, `thickness`, `resolution`, `threshold`,
      and `erosion` (relief, flat, balloon, voxel, voxel-stack shipped)
- [x] Remaining modes: smooth, bevel, contour (marching squares at 0.5),
      lowpoly, plus `inflate`, `smoothingSteps`, `decimate`, and `palette`
- [x] `meshwick_displace` — apply that height field to an existing node along
      normals or Y (texture detail on a character beats generating a new blob)
- [x] `meshwick_palette` — snap vertex colours to N colours with optional dither
- [x] `meshwick_image_mask` — reuse the alpha mask for sculpt pinning (only move the
      pixels that are opaque), with soft/hard thresholds, inversion, and a clear reset
- [x] Greedy-mesh voxel output so higher resolutions stay under the triangle cap
- [x] Origami mesh style from the aethersculpt archive (jittered grid,
      alternating diagonal folds, hard faceted normals)

### Material and library gaps

- [x] `circuit` procedural texture — ported from the polyforge archive; the
      design also ships as a shader
- [x] Balloon seam crinkles and membrane weld — `seam` adds a noisy ring
      just inside the silhouette; `weld` raises a thin rim so the balloon reads
      as a welded membrane
- [x] Optional emission and opacity fields on the material schema — ported
      from polyforge's material model

### Sculpt verbs still missing

- [x] `meshwick_melt` — sag proportional to height, mass slumping outward, and
      uneven drips pulled from the base rim (as a sculpt op)
- [x] `meshwick_hammer` — localised dent at a strike point and radius, with a
      raised lip around the strike
- [x] Resolidify after melt (a sealed shell over the drips), and a shard spray on
      hammer (the destruction half)
- [x] `meshwick_solidify` — a closed shell of the given thickness, with rims
      stitched along open edges
- [x] `meshwick_flatten` — squash toward a plane on any axis, with the plane placed
      by offset
- [x] `meshwick_decimate` — quadric edge collapse to a ratio or absolute triangle
      target, with boundary penalties so silhouettes survive
- [x] Auto-build LOD levels with decimate (`meshwick_auto_lod`), so a detail
      set is generated from one source mesh rather than assembled by hand
- [x] Standalone `meshwick_explode` — island or per-face separation with a seeded
      outward distance, paired with `meshwick_merge` for reassembly (scatter already
      covers radial debris)

### Destruction

- [x] `meshwick_boolean` — union, subtract, and intersect on world-space meshes
      with a built-in BSP CSG core, no added dependency

### Generators

- [x] `meshwick_gear` — spur, bevel, rack, and chain from teeth, radius,
      thickness, and bore; a chain is a closed loop of interleaved oval links
      built from swept tubes, seated on the ground, and capped at 5,760 triangles
- [x] `meshwick_rope` — swept tube between two points with parabolic sag and twist
- [x] `meshwick_drape` — mass-spring cloth over a target with height-field
      collision, floor pooling, seeded jitter, and a triangle-budget cap
- [x] `meshwick_erode` — thermal talus relaxation plus hydraulic carving from
      flow accumulation, changing heights only
- [x] `meshwick_scatter` — seeded population of one or more meshes over a disc
      with yaw and scale jitter
- [x] `meshwick_path_array` — even arc-length array along a polyline, with
      Catmull-Rom smoothing, tangent alignment, and end taper
- [x] `meshwick_attach` — bake a prop into a named bone socket at a sampled pose,
      with bone-local offset and extra rotation

### Diagnostics and finish

- [x] `meshwick_stats` — vertex, triangle, edge, and bound counts plus volume,
      area, and watertightness for one mesh or the whole scene
- [x] `meshwick_validate` — report open edges, non-manifold edges, degenerate
      faces, duplicate or unreferenced vertices, and non-finite coordinates
- [x] `meshwick_silhouette` — project at 0/45/90 degrees, report width-by-height
      profiles, and flag box, disc, cone, jagged, or asymmetric silhouettes
- [x] `meshwick_joint_fill` — append bone-pinned spheres at joints to hide the
      gaps rigid weights leave on characters
- [x] `meshwick_paint_rule` — paint vertex colours by world height, slope, seeded
      noise, or per-vertex variation
- [x] `meshwick_collision` — world-space box, incremental convex hull, and capsule
      proxies
- [x] `meshwick_bake_impostor` — software-rendered 8-view sprite sheet returned as
      a PNG data URL
- [x] Mask-aware displacement — `meshwick_displace` scales height by PNG alpha, so
      a cut-out silhouette leaves its background flat (`mask: false` opts out)
- [x] Contract checks — `meshwick_check` reports topology, watertightness, triangle
      budget, ground contact, size tolerance, and a 48-ray minimum-wall
      measurement, with a Check panel in the Inspector
- [x] Genus and components — `meshwick_stats` derives handles and connected
      components from the Euler characteristic
- [x] Exact CSG — optional Manifold WASM backend for `meshwick_boolean`, with a
      synchronous BSP fallback for open or rejected meshes

### Content

- [x] Aethersculpt's five image-driven presets (Cyber AstroBot, Kawaii Dino,
      Retro 8-Bit Knight, Imperial Phoenix Medallion, Mylar Star Balloon) as
      self-contained `meshwick_png_3d` templates. The source art was not in the
      archive, so the bundled PNGs are procedural template art tuned to each
      silhouette.

### Project and hosting

- [x] Apache-2.0 licence — `LICENSE`, the `license` field in `package.json`, and
      a `CITATION.cff` for the README measurements
- [x] Keyless by configuration — `MESHWICK_FORGE_KEYLESS` ignores any configured
      key, so a public instance runs the pattern planner instead of the owner's
      wallet
- [x] Forge repair round — a rejected plan returns to the model once with the
      validator's exact errors, and the response reports `attempts` / `repaired`
- [x] WebGL context recovery — a lost context is kept restorable, announced over
      the stage, and rebuilt as a fresh canvas
- [x] Release downloads — a `v*` tag builds the standalone Node server, copies
      the runtime PGLite and Manifold WASM assets into it, smoke-tests the
      packaged server over MCP, and attaches `meshwick-<version>-windows.zip`
      and `meshwick-<version>-unix.tar.gz` to GitHub Releases
- [ ] A public demo — the hosted instance and the About link, once a host is
      chosen

## Archive reference

Everything found in `~/Downloads/tools` so it is not lost. Shipped items are
marked; the rest is folded into the sections above.

**aethersculpt-3d** — image→3D with four generators and a distance transform:

- [x] `voxelMesh` exposed-face census (drove `meshwick_png_3d` voxel and
      voxel-stack). Theirs culls 6 neighbours per pixel and emits one cube per
      pixel; ours uses per-cell slabs, which is why greedy meshing is still
      queued for higher resolutions.
- [x] `balloonMesh` chamfer distance field and `pow(d, k)` inflation
- [x] `reliefMesh` bas-relief from luminance
- [x] `origamiMesh` jittered grid with alternating diagonal folds, two-sided
      geometry, and hard faceted normals (shipped as the `meshwick_png_3d` origami
      mode)
- [x] `distanceTransform` (ported as a chamfer field inside `image-mesh.ts`)
- [x] Five image-driven presets — shipped as bundled `meshwick_png_3d`
      templates, the Image to 3D shelf, and a build test per preset (see
      Content above)

**polyforge-3d** — MCP modeler whose tool surface overlaps Meshwick:

- [x] Ring and dodecahedron primitives
- [x] Carbon fibre, brushed metal, sci-fi plating, and weathered metal textures
- [x] Circuit texture (procedural `circuit`: seeded traces, pads, vias, and
      chips)
- [x] Emission and opacity on the material schema (emissive colour and
      intensity plus opacity, with Inspector sliders and GLB export)
- Note: `create_primitive`, `modify_mesh`, `create_material`, and
      `apply_texture` map onto Meshwick's existing tools, so no port is needed.

## Asset library acceptance notes

- Assets are user-created prefabs saved from the current selection, or from the
  whole scene when nothing is selected.
- Everything stays local in the browser's IndexedDB. The server only keeps the
  live MCP session copy and does not write prefab contents to project storage.
- The open Meshwick tab mirrors local changes to the agent and adopts agent-created
  or agent-deleted assets. Without the tab open, MCP asset operations cannot
  reach the browser library.
- Saved assets keep their material, pivot, transform, model geometry, texture
  data URLs, and any groups fully contained in the selection.
- Nested groups store direct members in `nodeIds` and a parent in `parentId`.
  Selecting a group includes its descendants; grouping a subset inside a group
  creates a child assembly. Prefabs remap both node/group IDs and parent links,
  and keep parent-only groups.
- Imported models expose one material slot per source material in traversal
  order. A slot override replaces that material in the viewport and GLB export;
  untouched slots keep their original source material.
- Animation is saved in the scene document as node/property tracks with time and
  value keys. Transform tracks preview in Meshwick and export as a single glTF
  animation clip; color and opacity tracks preview locally because glTF material
  animation needs an extension. MCP clients use `meshwick_animate`.
- LOD sets order existing meshes from highest to lowest detail with a camera
  distance per lower level. The viewport switches automatically, selecting a
  level previews it, and GLB export writes an MSFT_lod chain with lower nodes
  off-scene so clients without the extension load only the highest level.
  Prefabs keep any LOD sets fully contained in the saved selection.
- Texture baking renders the selected Meshwick mesh in UV space with its current
  procedural material, active environment lights, and point lights, then attaches
  the 512px PNG as the material's image albedo. The baked result is ordinary
  scene data, so it saves, becomes a prefab, and embeds in GLB exports. Baking is
  available for built-in mesh nodes; imported models keep their source materials
  and per-slot overrides.
- A rig binds one mesh node — built-in or imported — to a vertical chain of 2–12 bones. Vertices
  are auto-weighted to their two nearest bone segments. Pose mode edits local
  Euler rotations, and each edit writes a pose key at the playhead. Pose keys
  sample during playback and export as quaternion bone tracks beside the existing
  glTF animation. Rigs are scene data with undo, project/prefab support, and MCP
  tools (`meshwick_rig`, `meshwick_pose`). The selected bone's influence can be shown as
  a heatmap and painted directly with an add/subtract brush. Painted vertices
  store up to four bone influences, replace automatic weights only where
  painted, and export as the normal GLB skin attributes; one stroke is one undo
  step and resetting removes all painted overrides. Imported GLB/OBJ models bind
  the same way: the hierarchy is merged into one geometry that keeps its material
  slots, and the rig drives it in the viewport and in GLB export. Multi-part kits
  and planes are not riggable; OBJ/STL export writes the undeformed bind mesh.
