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

## Next

- [ ] **Animation** — keyframes for transforms and material properties,
      timeline, playback, and animation export.
- [ ] **LODs** — named detail levels, automatic distance switching in the
      viewport, and GLB export of the LOD set.
- [ ] **Texture baking** — bake procedural shader/lighting to an image map and
      attach it as an albedo texture.
- [ ] **Rigging and skinning** — armature creation, bone weights, pose mode, and
      animated GLB export.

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
