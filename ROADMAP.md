# Kiln roadmap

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
- [x] MCP asset tools: `kiln_list_assets`, `kiln_save_asset`, `kiln_add_asset`, `kiln_delete_asset`
- [x] Dedicated `/api/assets` session sync so prefabs do not inflate the scene pull
- [x] Per-part material slots on imported models with per-slot overrides and GLB material export
- [x] **Animation** — transform and material keyframes, inspector timeline,
      viewport playback, `kiln_animate`, and transform animation in GLB export
- [x] **LODs** — named detail levels, automatic distance switching in the
      viewport, and MSFT_lod GLB export of the LOD set
- [x] **Texture baking** — bake the current procedural material and studio
      lighting into an image albedo with one Inspector action
- [x] **Rigging and skinning** — automatic bone chains, paintable per-vertex
      weights with a per-bone heatmap, pose mode, keyed bone animation, and
      skinned GLB export

## Next

- [ ] No queued slices.

## Asset library acceptance notes

- Assets are user-created prefabs saved from the current selection, or from the
  whole scene when nothing is selected.
- Everything stays local in the browser's IndexedDB. The server only keeps the
  live MCP session copy and does not write prefab contents to project storage.
- The open Kiln tab mirrors local changes to the agent and adopts agent-created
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
  value keys. Transform tracks preview in Kiln and export as a single glTF
  animation clip; color and opacity tracks preview locally because glTF material
  animation needs an extension. MCP clients use `kiln_animate`.
- LOD sets order existing meshes from highest to lowest detail with a camera
  distance per lower level. The viewport switches automatically, selecting a
  level previews it, and GLB export writes an MSFT_lod chain with lower nodes
  off-scene so clients without the extension load only the highest level.
  Prefabs keep any LOD sets fully contained in the saved selection.
- Texture baking renders the selected Kiln mesh in UV space with its current
  procedural material, active environment lights, and point lights, then attaches
  the 512px PNG as the material's image albedo. The baked result is ordinary
  scene data, so it saves, becomes a prefab, and embeds in GLB exports. Baking is
  available for built-in mesh nodes; imported models keep their source materials
  and per-slot overrides.
- A rig binds one built-in mesh node to a vertical chain of 2–8 bones. Vertices
  are auto-weighted to their two nearest bone segments. Pose mode edits local
  Euler rotations, and each edit writes a pose key at the playhead. Pose keys
  sample during playback and export as quaternion bone tracks beside the existing
  glTF animation. Rigs are scene data with undo, project/prefab support, and MCP
  tools (`kiln_rig`, `kiln_pose`). The selected bone's influence can be shown as
  a heatmap and painted directly with an add/subtract brush. Painted vertices
  store up to four bone influences, replace automatic weights only where
  painted, and export as the normal GLB skin attributes; one stroke is one undo
  step and resetting removes all painted overrides. Imported models, multi-part
  kits, and planes are not riggable; OBJ/STL export writes the undeformed bind
  mesh.
