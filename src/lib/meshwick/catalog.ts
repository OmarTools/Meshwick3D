import { ANIMATION_PROPERTIES, ENVIRONMENTS, EXTRUDES, KITS, LATHES, MAX_LODS, MAX_LOD_LEVELS, MAX_RIG_BONES, MAX_RIGS, NODE_CAP, PRIMITIVES, RECIPES, SHADING_MODES, TEXTURES } from "./types";
import { IMAGE_MODES } from "./image-mesh";
import { IMAGE_PRESETS } from "./image-presets";
import { EXPLODE_MODES } from "./explode";
import { BOOLEAN_OPS } from "./boolean";
import { COLLISION_SHAPES } from "./collision";
import { PAINT_RULES } from "./paint";
import { ERODE_MODES } from "./erode";
import { GEAR_STYLES } from "./generators";
import { LOWPOLY, MAX_POLY_TRIANGLES, MAX_POLY_VERTICES } from "./lowpoly";
import { SCULPT_OPS } from "./sculpt";
import { SHADERS } from "./shaders";
import { POSE_PRESETS, RIG_TEMPLATES } from "./rig-templates";
import { UV_MODES } from "./uv";
import { LAB_PATTERNS } from "./texture-lab";
import { TEXTURE_RECIPE_PRESETS } from "./texture-recipe";

const vec = {
  type: "array",
  items: { type: "number" },
  minItems: 3,
  maxItems: 3,
  description: "Meters. Y is up. Position is the base center, so y=0 sits on the ground.",
};

const material = {
  type: "object",
  properties: {
    color: { type: "string", description: "#rrggbb" },
    accent: { type: "string" },
    metalness: { type: "number" },
    roughness: { type: "number" },
    emissive: { type: "string" },
    emissiveIntensity: { type: "number" },
    opacity: { type: "number" },
    wireframe: { type: "boolean" },
    texture: { type: "string", enum: [...TEXTURES] },
    textureScale: { type: "number" },
    image: { type: "string", description: "Optional data:image/png|jpeg|webp;base64 albedo texture. The file limit is 2 MB." },
    imageName: { type: "string" },
    normalImage: { type: "string", description: "Optional tangent-space normal map data URL." },
    normalName: { type: "string" },
    normalScale: { type: "number", minimum: 0, maximum: 4, description: "Normal-map strength. Default 1." },
    metallicRoughnessImage: { type: "string", description: "Optional packed metallic-roughness map: roughness in G, metalness in B." },
    metallicRoughnessName: { type: "string" },
    uvScale: { type: "array", items: { type: "number" }, minItems: 2, maxItems: 2 },
    uvOffset: { type: "array", items: { type: "number" }, minItems: 2, maxItems: 2 },
    uvRotation: { type: "number" },
    shader: { type: "string", enum: SHADERS.map((shader) => shader.id) },
    shaderSpeed: { type: "number", description: "0 pauses the shader. 1 is the authored speed." },
  },
};

const place = {
  name: { type: "string" },
  position: vec,
  rotation: { ...vec, description: "Euler degrees, yaw-only keeps the base on the ground." },
  scale: vec,
  material,
};

export type ToolSpec = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
};

const SHADER_IDS = SHADERS.map((shader) => shader.id);

/** One JSON payload an agent can read to discover everything the studio can build. */
export function catalogResource() {
  return {
    units: "meters; Y is up; node position is the base center, so y=0 sits on the ground",
    primitives: [...PRIMITIVES],
    kits: [...KITS],
    lowpoly: [...LOWPOLY],
    lathes: [...LATHES],
    extrudes: [...EXTRUDES],
    textures: [...TEXTURES],
    environments: [...ENVIRONMENTS],
    shaders: SHADER_IDS,
    recipes: [...RECIPES],
    limits: { nodes: NODE_CAP, lights: 8, lods: MAX_LODS, lodLevels: MAX_LOD_LEVELS, rigs: MAX_RIGS, bonesPerRig: MAX_RIG_BONES, lowpolyVertices: MAX_POLY_VERTICES, lowpolyTriangles: MAX_POLY_TRIANGLES, composeOperations: 24 },
  };
}

const RAW_TOOLS: ToolSpec[] = [
  {
    name: "meshwick_get_scene",
    description: "Summarize the current scene: names, ids, transforms, materials, shaders, and camera.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "meshwick_activity",
    description:
      "List recent agent tool calls for this MCP session. Each entry includes the tool, bounded arguments, status, duration, summary, scene revisions, and whether a bounded pre-call snapshot is available for revert.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "meshwick_revert_activity",
    description:
      "Restore the live session scene to the state before a recorded tool call. Get the id from meshwick_activity or meshwick/pull. Later calls are discarded; calls without a retained snapshot are rejected.",
    inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
  },
  {
    name: "meshwick_load_scene",
    description: "Replace the working scene with a full scene document.",
    inputSchema: { type: "object", properties: { scene: { type: "object" } }, required: ["scene"] },
  },
  {
    name: "meshwick_clear",
    description: "Remove every node and point light. Keeps the environment and camera.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "meshwick_set_environment",
    description: "Set the viewport mood.",
    inputSchema: { type: "object", properties: { environment: { type: "string", enum: [...ENVIRONMENTS] } }, required: ["environment"] },
  },
  {
    name: "meshwick_add_primitive",
    description: `Add a mesh primitive: ${PRIMITIVES.join(", ")}.`,
    inputSchema: {
      type: "object",
      properties: { shape: { enum: [...PRIMITIVES] }, size: { type: "number" }, width: { type: "number" }, height: { type: "number" }, depth: { type: "number" }, radius: { type: "number" }, inner: { type: "number", description: "Inner radius for ring primitives." }, ...place },
      required: ["shape"],
    },
  },
  {
    name: "meshwick_add_kit",
    description: `Add an authored prop kit: ${KITS.join(", ")}. Prefer kits over piles of boxes.`,
    inputSchema: { type: "object", properties: { kit: { enum: [...KITS] }, ...place }, required: ["kit"] },
  },
  {
    name: "meshwick_add_lathe",
    description: `Add a turned profile: ${LATHES.join(", ")}.`,
    inputSchema: { type: "object", properties: { preset: { enum: [...LATHES] }, ...place }, required: ["preset"] },
  },
  {
    name: "meshwick_add_extrude",
    description: `Extrude a preset silhouette: ${EXTRUDES.join(", ")}.`,
    inputSchema: { type: "object", properties: { preset: { enum: [...EXTRUDES] }, ...place }, required: ["preset"] },
  },
  {
    name: "meshwick_add_lowpoly",      description: `Add a flat-shaded lowpoly model. Presets: ${LOWPOLY.join(", ")}. Or author one with vertices ([[x,y,z], ...], max ${MAX_POLY_VERTICES}) and faces (triangles, max ${MAX_POLY_TRIANGLES}). The mesh is dropped so its lowest point sits on y=0.`,
    inputSchema: {
      type: "object",
      properties: {
        preset: { enum: [...LOWPOLY] },
        vertices: {
          type: "array",
          items: { anyOf: [{ type: "number" }, { type: "array", items: { type: "number" }, minItems: 3, maxItems: 3 }] },
          description: "[[x,y,z], ...] or a flat xyz list.",
        },
        faces: {
          type: "array",
          items: { anyOf: [{ type: "integer", minimum: 0 }, { type: "array", items: { type: "integer", minimum: 0 }, minItems: 3, maxItems: 3 }] },
          description: "[[i,j,k], ...] or a flat index list.",
        },
        ...place,
      },
    },
  },
  {
    name: "meshwick_add_character",
    description:
      "Add a rigged lowpoly humanoid as one skinned, vertex-coloured mesh with an 11-bone armature (Hips, Spine, Head, two arms, two forearms, two thighs, two shins). Presets: soldier. height is metres from sole to helmet crown (1.2-2.4, default 1.8); build scales the body sideways (0.7-1.4, default 1). Gear is pre-weighted, so meshwick_pose bends the head, arms and legs cleanly and the weight brush can repaint any vertex.",
    inputSchema: {
      type: "object",
      properties: {
        preset: { type: "string", enum: ["soldier"], description: "Defaults to soldier." },
        height: { type: "number", description: "Overall height in metres, 1.2 to 2.4. Default 1.8." },
        build: { type: "number", description: "Sideways thickness, 0.7 to 1.4. Default 1." },
        ...place,
      },
    },
  },
  {
    name: "meshwick_gear",
    description:
      "Generate a toothed gear as one mesh seated on y=0. styles: spur (straight teeth), bevel (deeper, pointier teeth), rack (a straight bar with teeth along it), chain (a closed loop of interlocking links, where radius is the loop radius, teeth is the link count and thickness the wire diameter). teeth 6-48, radius 0.1-2 m, thickness 0.02-0.6 m, bore is the hole radius as a fraction of radius (0-0.65, default 0.25; unused by chain).",
    inputSchema: {
      type: "object",
      properties: {
        style: { type: "string", enum: [...GEAR_STYLES], description: "Defaults to spur." },
        teeth: { type: "number", description: "6 to 48. Default 16." },
        radius: { type: "number", description: "Outer radius in metres, 0.1 to 2. Default 0.35." },
        thickness: { type: "number", description: "Gear thickness in metres, 0.02 to 0.6. Default 0.1." },
        bore: { type: "number", description: "Bore radius as a fraction of radius, 0 to 0.65. Default 0.25." },
        ...place,
      },
    },
  },
  {
    name: "meshwick_rope",
    description:
      "Generate a swept tube between two points with a parabolic sag and optional twist, which suits cables, ropes, chains, and hanging vines. from and to are [x, y, z] in scene space; radius is the tube radius in metres, sag bends the middle downward, and twist turns the cross-section along the length.",
    inputSchema: {
      type: "object",
      properties: {
        from: { type: "array", items: { type: "number" }, description: "Start point [x, y, z]. Default [-0.6, 0.8, 0]." },
        to: { type: "array", items: { type: "number" }, description: "End point [x, y, z]. Default [0.6, 0.8, 0]." },
        radius: { type: "number", description: "Tube radius in metres, 0.005 to 0.4. Default 0.03." },
        sag: { type: "number", description: "Metres the middle drops, 0 to 3. Default 0.25." },
        twist: { type: "number", description: "Degrees of twist along the length. Default 90." },
        segments: { type: "number", description: "Length subdivisions, 3 to 64. Default 16." },
        sides: { type: "number", description: "Cross-section sides, 4 to 16. Default 6." },
      },
    },
  },
  {
    name: "meshwick_png_3d",
    description:
      "Turn a PNG silhouette into a vertex-coloured lowpoly mesh. image is a data URL (data:image/png;base64,...), or pass a preset instead: cyber-astrobot, kawaii-dino, retro-8bit-knight, imperial-phoenix-medallion, mylar-star-balloon. modes: relief (luminance drives height), flat (uniform slab), smooth (relaxed luminance relief), bevel (flat slab with inset chamfered edges), balloon (inflated by distance to the silhouette edge), voxel (blocky uniform slab), voxel-stack (blocky stepped height), contour (marching-squares silhouette at alpha 0.5), lowpoly (relief decimated toward a triangle ratio), origami (jittered folded paper with two-sided faceted triangles). Voxel modes merge same-height, same-colour cells, so dense grids stay under the triangle cap. Alpha below threshold is cut away; erosion trims one pixel ring per pass. size is the longest side in metres (default 2), thickness the extrusion depth (default 0.35), resolution the grid detail (8-64). inflate shapes the balloon exponent; seam adds silhouette crinkles; weld raises a welded membrane rim; smoothingSteps relaxes height fields; bevel sets chamfer width as a fraction of a cell; decimate sets the lowpoly ratio; palette snaps vertex colours to hex swatches.",
    inputSchema: {
      type: "object",
      properties: {
        image: { type: "string", description: "PNG as a data URL or bare base64. Optional when preset is set." },
        preset: { type: "string", enum: [...IMAGE_PRESETS], description: "Bundled image template; overrides the default mode, palette, and balloon options." },
        mode: { type: "string", enum: [...IMAGE_MODES], description: "Defaults to relief." },
        size: { type: "number", description: "Longest side in metres, 0.2 to 8. Default 2." },
        thickness: { type: "number", description: "Extrusion depth in metres, 0.02 to 4. Default 0.35." },
        resolution: { type: "number", description: "Grid cells along the longest side, 8 to 64. Default 40." },
        threshold: { type: "number", description: "Alpha cutoff 1-255. Default 128." },
        erosion: { type: "number", description: "Erosion passes, 0 to 6. Default 0." },
        inflate: { type: "number", description: "Balloon exponent, 0.5 to 4. Default 1.25." },
        seam: { type: "number", description: "Balloon seam crinkle strength, 0 to 1. Default 0." },
        weld: { type: "number", description: "Balloon welded membrane rim, 0 to 1. Default 0." },
        smoothingSteps: { type: "integer", description: "Height-field smoothing passes, 0 to 8. Smooth mode defaults to 4." },
        bevel: { type: "number", description: "Bevel width as a fraction of one grid cell, 0 to 0.9. Default 0.35." },
        decimate: { type: "number", description: "Triangle ratio for lowpoly or an explicit decimation pass, 0.02 to 0.98. Lowpoly defaults to 0.35." },
        palette: { type: "array", items: { type: "string" }, description: "Optional hex palette for vertex colours, up to 16 swatches." },
        ...place,
      },
      anyOf: [{ required: ["image"] }, { required: ["preset"] }],
    },
  },
  {
    name: "meshwick_image_mask",
    description:
      "Pin part of a mesh to a PNG alpha silhouette for sculpting. The image is projected over the mesh's XZ bounds; transparent pixels get a 0 mask and opaque pixels a 1. Every later sculpt op scales its movement by that mask, so only the silhouette moves. The mask survives smooth, inflate, bend, taper, twist, spherify, crumple, melt, hammer, and flatten; subdivide, decimate, and solidify rebuild the vertex order and clear it. Pass clear true to remove the mask. threshold 1-255 hardens the alpha edge, and invert pins the transparent region instead.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
        image: { type: "string", description: "PNG as a data URL or bare base64. Omit with clear true." },
        threshold: { type: "number", description: "Alpha cutoff 0-255. Default 0 keeps the soft alpha edge." },
        invert: { type: "boolean", description: "Pin transparent pixels instead of opaque ones." },
        clear: { type: "boolean", description: "Remove the current sculpt mask instead of applying an image." },
      },
      required: ["id"],
    },
  },
  {
    name: "meshwick_displace",
    description:
      "Push an existing mesh along its normals or up Y using a PNG height field. image is a data URL (data:image/png;base64,...). The mapping is a planar projection over the mesh's XZ bounds, so it suits rocks, terrain, plates, and character fronts. amount is metres at full white, -2 to 2 (default 0.12); negative carves inward. channel reads luminance or alpha. Transparent pixels stay unmoved by default, so a cut-out silhouette crops the displacement instead of raising its background; pass mask false for the old full-rectangle mapping. Vertex count, vertex colours, and any rig stay unchanged.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
        image: { type: "string", description: "PNG as a data URL or bare base64." },
        amount: { type: "number", description: "Metres at full white, -2 to 2. Default 0.12." },
        axis: { type: "string", enum: ["normals", "y"], description: "Displace along normals (default) or straight up Y." },
        channel: { type: "string", enum: ["luminance", "alpha"], description: "Height source. Default luminance." },
        mask: { type: "boolean", description: "Leave transparent pixels unmoved. Default true." },
      },
      required: ["id", "image"],
    },
  },
  {
    name: "meshwick_palette",
    description:
      "Snap a mesh's vertex colours to a fixed palette. colors is an array of hex strings (up to 16). dither mixes the two nearest swatches with a stable hash, so a smooth gradient reads as texture instead of banding. The mesh must already have vertex colours, which lowpoly, character, and meshwick_png_3d meshes do.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
        colors: { type: "array", items: { type: "string" }, description: "Hex colours such as #c2a878." },
        dither: { type: "boolean", description: "Mix the two nearest swatches. Default false." },
      },
      required: ["id", "colors"],
    },
  },
  {
    name: "meshwick_explode",
    description:
      "Split a mesh into loose pieces without breaking the geometry apart physically. islands separates disconnected vertex graphs (real seams), while faces detaches every triangle, which suits exploded technical views of a single shell. distance pushes each piece away from the mesh centre in metres; keep it at 0 to separate the pieces in place. Pass dropRig to explode a rigged character, which discards the rig.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
        mode: { type: "string", enum: [...EXPLODE_MODES], description: "Defaults to islands." },
        distance: { type: "number", description: "Metres each piece moves outward, 0 to 2. Default 0.25." },
        seed: { type: "number", description: "Repeatable spread and jitter. Default 5." },
        max: { type: "number", description: "Piece budget, 1 to 48. Default 48." },
        dropRig: { type: "boolean", description: "Discard the node's rig instead of refusing." },
      },
      required: ["id"],
    },
  },
  {
    name: "meshwick_scatter",
    description:
      "Populate an area with seeded copies of one or more meshes, which is how you fill a forest, a rubble field, or a crowd without placing each one. Copies are uniform-random over a disc, keep the source material and mesh, and get a jittered yaw and scale. center is the disc centre in scene space and radius its size in metres.",
    inputSchema: {
      type: "object",
      properties: {
        ids: { type: "array", items: { type: "string" }, description: "One or more source mesh ids." },
        count: { type: "number", description: "Copies per source mesh, 1 to 48. Default 12." },
        radius: { type: "number", description: "Disc radius in metres, 0.1 to 20. Default 3." },
        center: { type: "array", items: { type: "number" }, description: "Disc centre [x, y, z]. Default the origin." },
        seed: { type: "number", description: "Layout seed; the same seed repeats the scatter." },
        scaleJitter: { type: "number", description: "Random scale variation, 0 to 0.8. Default 0.15." },
        spin: { type: "number", description: "Maximum random yaw in degrees, 0 to 360. Default 360." },
      },
      required: ["ids"],
    },
  },
  {
    name: "meshwick_path_array",
    description:
      "Repeat one or more meshes along a path, evenly spaced by arc length, which suits fence posts, railings, lamps, and trails of debris. points is a polyline of [x, y, z] anchors; raise smooth to round the corners with a Catmull-Rom curve. align turns each copy to face along the path, and scaleEnd tapers the array from full size at the start to that multiple at the end.",
    inputSchema: {
      type: "object",
      properties: {
        ids: { type: "array", items: { type: "string" }, description: "One or more source mesh ids." },
        points: {
          type: "array",
          items: { type: "array", items: { type: "number" } },
          description: "Path anchors as [x, y, z]; at least two, up to 24.",
        },
        count: { type: "number", description: "Copies per source mesh, 2 to 48. Default 6." },
        align: { type: "boolean", description: "Turn each copy to face along the path. Default true." },
        smooth: { type: "number", description: "Catmull-Rom subdivisions per segment, 0 to 8. Default 0 (straight segments)." },
        scaleEnd: { type: "number", description: "Scale multiplier at the end of the path, 0.05 to 4. Default 1." },
      },
      required: ["ids", "points"],
    },
  },
  {
    name: "meshwick_drape",
    description:
      "Simulate a cloth sheet falling onto an existing mesh and add the settled cloth as a new lowpoly node. Use it for tablecloths, tarps over crates, and banners over terrain. Collision is a vertical height field, so the cloth settles over the top surface and hangs to the floor but cannot tuck underneath an overhang. size is the sheet width in metres (defaults to 1.8x the target footprint).",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Target mesh node id to drape over." },
        size: { type: "number", description: "Sheet width in metres, 0.1 to 20. Defaults to the target footprint plus a margin." },
        resolution: { type: "number", description: "Grid segments per side, 4 to 40. Default 20." },
        steps: { type: "number", description: "Simulation steps, 10 to 600. Default 150." },
        stiffness: { type: "number", description: "Constraint stiffness, 0.1 to 1. Default 0.7." },
        thickness: { type: "number", description: "Collision offset in metres, 0.001 to 0.2. Default 0.012." },
        seed: { type: "number", description: "Seed for the tiny grid jitter that breaks symmetry." },
      },
      required: ["id"],
    },
  },
  {
    name: "meshwick_erode",
    description:
      "Erode an existing mesh in place to weather terrain. thermal relaxes slopes steeper than the talus angle by moving height downhill; hydraulic routes rainfall to the steepest descent, carves channels where flow and slope are high, and drops a little sediment downstream. Only Y changes, so topology, XZ layout, materials, and uv/colour data are preserved. Use smooth to soften the resulting facets.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Target mesh node id." },
        mode: { type: "string", enum: [...ERODE_MODES], description: "Defaults to both." },
        iterations: { type: "number", description: "Thermal relax passes, 1 to 12. Default 3." },
        talus: { type: "number", description: "Talus angle in degrees, 5 to 60. Default 32." },
        strength: { type: "number", description: "How much material each thermal pass moves, 0.05 to 1. Default 0.35." },
        flow: { type: "number", description: "Deepest hydraulic channel as a fraction of the mesh relief, 0 to 0.3. Default 0.08." },
        smooth: { type: "number", description: "Post-erosion smoothing passes, 0 to 5. Default 1." },
      },
      required: ["id"],
    },
  },
  {
    name: "meshwick_attach",
    description:
      "Bake a prop into a rig bone socket so a sword sits in the hand or a pack rides the spine. The bone pose is sampled at time, then the prop's position and rotation are set to the bone's world transform with an optional bone-local offset and extra rotation. Bones match by id or by name, ignoring case and punctuation, so hand.R and Hand both work. The result is static placement, not a live parent link.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Prop node id to move." },
        rig: { type: "string", description: "Rig id or the id of the rigged mesh node." },
        bone: { type: "string", description: "Bone id or name, such as hand, Hand, or b2." },
        time: { type: "number", description: "Scene time in seconds to sample the pose at. Default 0." },
        offset: { type: "array", items: { type: "number" }, description: "Bone-local offset [x, y, z] in metres. y runs down the bone." },
        rotation: { type: "array", items: { type: "number" }, description: "Extra local Euler rotation [x, y, z] in degrees." },
      },
      required: ["id", "rig", "bone"],
    },
  },
  {
    name: "meshwick_stats",
    description:
      "Report read-only mesh statistics as JSON. Pass id for one mesh and get vertices, triangles, unique edges, boundary and non-manifold edges, degenerate faces, duplicate and unreferenced vertices, bounds, volume, surface area, connected components, genus, and watertightness. Omit id for a scene summary with per-mesh counts.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Optional mesh node id. Omit for the whole scene." },
      },
    },
  },
  {
    name: "meshwick_validate",
    description:
      "Check one mesh or the whole scene for topology problems and return JSON: open edges, non-manifold edges, degenerate faces, duplicate vertices, unreferenced vertices, and non-finite coordinates. Read-only; it reports issues and never edits the scene.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Optional mesh node id. Omit to check every mesh." },
      },
    },
  },
  {
    name: "meshwick_check",
    description:
      "Run an engineering contract on one mesh and return JSON with pass/fail checks. Checks topology, optional watertightness, maxTriangles, ground contact at Y=0, overall size against an expected size and tolerance in meters, and minimum wall thickness measured with a 4x4 axis-aligned ray grid. Also reports genus, components, volume, and the measured wall. Read-only; a failed contract is a report, not a tool error.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Mesh node id." },
        maxTriangles: { type: "number", description: "Triangle budget. Omit to skip." },
        watertight: { type: "boolean", description: "Require a closed surface." },
        ground: { type: "boolean", description: "Require the lowest point to sit on Y=0." },
        size: { type: "array", items: { type: "number" }, minItems: 3, maxItems: 3, description: "Expected X Y Z size in meters." },
        tolerance: { type: "number", description: "Allowed size or ground error in meters. Default 0.01." },
        minWall: { type: "number", description: "Required minimum wall thickness in meters." },
      },
      required: ["id"],
    },
  },
  {
    name: "meshwick_collision",
    description:
      "Generate a translucent collision proxy from a mesh and add it as a new node. box is the world-space AABB, hull is a convex hull of the sampled vertices (detail caps how many points are used), and capsule wraps the longest axis with a cylinder and hemispherical caps (sides and rings control density). The source node stays in place.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Source mesh node id." },
        shape: { type: "string", enum: [...COLLISION_SHAPES], description: "box, hull, or capsule. Default hull." },
        detail: { type: "number", description: "Hull sample cap, 64 to 4000 points. Default 1200." },
        sides: { type: "number", description: "Capsule cross-section sides, 6 to 24. Default 10." },
        rings: { type: "number", description: "Capsule hemisphere rings, 2 to 8. Default 3." },
        name: { type: "string", description: "Proxy node name." },
      },
      required: ["id"],
    },
  },
  {
    name: "meshwick_bake_impostor",
    description:
      "Bake an eight-view impostor sprite sheet without a renderer: rasterize the mesh with a z-buffered orthographic software renderer at 0/45/90/135/180/225/270/315 degrees and return a 4x2 RGBA PNG data URL in the note. size is the pixels per view (64 to 240, default 128) and elevation tilts the camera 0 to 45 degrees. Read-only; the caller saves or applies the image.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Mesh node id to bake." },
        size: { type: "number", description: "Pixels per view, 64 to 240. Default 128." },
        elevation: { type: "number", description: "Camera elevation in degrees, 0 to 45. Default 12." },
      },
      required: ["id"],
    },
  },
  {
    name: "meshwick_joint_fill",
    description:
      "Add low-poly spheres at rig bone heads and pin them 100% to their bone with weight overrides, hiding the gaps rigid skin weights open when a joint turns. Caps are appended to the rigged mesh in bind space, so they follow the pose. Cap every bone, or pass one bone to fill a single joint. scale sizes the caps relative to bone length.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Rigged mesh node id." },
        bone: { type: "string", description: "Optional bone id or name to cap only that joint." },
        scale: { type: "number", description: "Cap radius multiplier, 0.2 to 2. Default 1." },
        sides: { type: "number", description: "Sphere sides, 6 to 16. Default 8." },
        rings: { type: "number", description: "Sphere rings, 3 to 8. Default 4." },
      },
      required: ["id"],
    },
  },
  {
    name: "meshwick_silhouette",
    description:
      "Analyse a mesh silhouette without rendering: project world-space vertices at 0, 45, and 90 degrees, measure the width of each height band, and flag profiles that read as a box, disc, cone, jagged shape, or asymmetric form. Returns JSON with the per-angle width profiles, fill ratios, flags, a 0-1 primitive score, and a verdict. Read-only.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Mesh node id to analyse." },
        bins: { type: "number", description: "Vertical bands per profile, 8 to 64. Default 16." },
      },
      required: ["id"],
    },
  },
  {
    name: "meshwick_paint_rule",
    description:
      "Paint vertex colours in place from a rule, blending from one hex colour to another. height maps world Y across the mesh bounds, slope maps how far the average normal tips away from vertical, noise is seeded smooth value noise at scale cycles per metre, and variation gives each vertex a seeded random tone. Rules read world space, so a rotated or moved node paints by what is visible.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Target mesh node id." },
        rule: { type: "string", enum: [...PAINT_RULES], description: "Defaults to height." },
        from: { type: "string", description: "Hex colour for t=0. Default #4a6b3a." },
        to: { type: "string", description: "Hex colour for t=1. Default #d8c9a3." },
        seed: { type: "number", description: "Noise and variation seed. Default 5." },
        scale: { type: "number", description: "Noise frequency in cycles per metre, 0.05 to 20. Default 1.5." },
      },
      required: ["id"],
    },
  },
  {
    name: "meshwick_boolean",
    description:
      "Combine two meshes with CSG: union fuses them, subtract cuts b out of a, and intersect keeps only the overlap. Both nodes are baked into world space and replaced by one result node unless keepInputs is true. Closed, manifold meshes work best; open shells and exactly coplanar faces can leave seams. engine auto uses the exact Manifold WASM kernel first and falls back to BSP when an input is not closed; bsp forces the old path. Results over the lowpoly triangle budget are refused, so decimate first.",
    inputSchema: {
      type: "object",
      properties: {
        a: { type: "string", description: "First mesh node id." },
        b: { type: "string", description: "Second mesh node id." },
        op: { type: "string", enum: [...BOOLEAN_OPS], description: "union, subtract, or intersect." },
        engine: { type: "string", enum: ["auto", "manifold", "bsp"], description: "auto tries the exact Manifold kernel and falls back to BSP; bsp forces the old path. Default auto over MCP." },
        keepInputs: { type: "boolean", description: "Keep both source nodes. Default false." },
        name: { type: "string", description: "Result node name." },
      },
      required: ["a", "b", "op"],
    },
  },
  {
    name: "meshwick_merge",
    description:
      "Weld two or more lowpoly or character meshes into one. Each node's position, rotation, and scale is baked into its vertices, and vertex colours are carried over (the first material's colour fills any mesh without colours). The source nodes are replaced by a single mesh at the origin, so an exploded diagram can be reassembled.",
    inputSchema: {
      type: "object",
      properties: {
        ids: { type: "array", items: { type: "string" }, description: "Two or more node ids." },
        name: { type: "string", description: "Name for the merged mesh." },
      },
      required: ["ids"],
    },
  },
  {
    name: "meshwick_sculpt",
    description:
      "Reshape an existing lowpoly or character mesh in place. ops: subdivide (4x triangles, optional smoothing), smooth (volume-preserving Taubin relaxation), inflate (offset along normals; a negative amount deflates), bend, taper, twist, spherify, crumple (seeded dents), melt (sag proportional to height plus uneven drips at the base), hammer (a localised dent at at/radius with a raised rim), decimate (quadric edge collapse to ratio or target triangles, which keeps the silhouette and drops painted weights), solidify (a closed shell of the given thickness, with rims on open edges), flatten (squash toward a plane along the axis by amount 0..1, positioned with offset). Melt can pass resolidify true (and optional thickness) to seal the drips into a shell. Hammer can pass spray 1-12 to throw tetra shard nodes from the strike. A PNG sculpt mask from meshwick_image_mask scales every deformer, so transparent regions stay pinned. amount is metres for inflate, crumple, melt, hammer, and solidify, degrees for bend and twist, -1..1 for taper, 0..1 for spherify and flatten. A rig survives every op; subdivide, decimate, solidify, and resolidified melt change the vertex order, so painted weights and the mask reset.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
        op: { type: "string", enum: [...SCULPT_OPS] },
        amount: { type: "number", description: "Metres for inflate, crumple, melt, and hammer, degrees for bend and twist, -1..1 for taper, 0..1 for spherify." },
        at: { type: "array", items: { type: "number" }, description: "Hammer strike point [x, y, z] in local mesh space. Defaults to the top centre." },
        radius: { type: "number", description: "Hammer strike radius in metres. Defaults to a third of the footprint." },
        ratio: { type: "number", description: "Decimate: fraction of triangles to keep, 0.02 to 0.98. Default 0.5." },
        target: { type: "number", description: "Decimate: absolute triangle count; overrides ratio." },
        offset: { type: "number", description: "Flatten: plane position within the axis bounds, 0 (low) to 1 (high). Default 0." },
        levels: { type: "number", description: "Subdivide passes, 1 to 2. Default 1." },
        iterations: { type: "number", description: "Smooth passes, 1 to 20. Default 2." },
        axis: { type: "string", enum: ["x", "y", "z"], description: "Bend direction; x or z. Default z." },
        seed: { type: "number", description: "Crumple noise seed. Same seed and mesh give the same dents." },
        pin: { type: "string", enum: ["none", "base"], description: "base keeps the lowest vertices fixed while inflating." },
        smooth: { type: "boolean", description: "Subdivide only: relax the finer mesh once." },
        resolidify: { type: "boolean", description: "Melt only: seal the melted surface into a closed shell." },
        thickness: { type: "number", description: "Melt resolidify: shell thickness in metres. Defaults to a quarter of amount." },
        spray: { type: "number", description: "Hammer only: small shard nodes thrown from the strike, 0 to 12. Default 0." },
      },
      required: ["id", "op"],
    },
  },
  {
    name: "meshwick_cut",
    description:
      "Slice a lowpoly or character mesh along a flat plane into two closed pieces that keep the node's transform, material and vertex colours. axis is the plane normal (x, y or z, default y), offset shifts it in metres from the mesh centre, and cap closes the cut face. The source node is replaced by '<name> A' and '<name> B'. Rigged meshes need dropRig.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
        axis: { type: "string", enum: ["x", "y", "z"], description: "Plane normal. Default y." },
        offset: { type: "number", description: "Metres from the mesh centre along the axis. Default 0." },
        cap: { type: "boolean", description: "Close the cut face. Default true." },
        dropRig: { type: "boolean", description: "Remove a rig on the source node before cutting." },
      },
      required: ["id"],
    },
  },
  {
    name: "meshwick_shatter",
    description:
      "Break a lowpoly or character mesh into 2-12 closed shards that keep the node's material and vertex colours. styles: radial (wedges around the centre, like a hammer blow), slab (parallel slices along axis), voronoi (seeded cells). spread throws the shards outward in metres, spin rotates each one by up to that many degrees, and settle tips each shard onto the ground so a break reads as rubble; seed repeats the layout. The source node is replaced by numbered pieces. Rigged meshes need dropRig.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
        pieces: { type: "number", description: "Shard count, 2 to 12. Default 6." },
        style: { type: "string", enum: ["radial", "slab", "voronoi"], description: "Defaults to radial." },
        axis: { type: "string", enum: ["x", "y", "z"], description: "Shatter axis. Default y." },
        seed: { type: "number", description: "Layout and scatter seed. Default 7." },
        spread: { type: "number", description: "Metres each shard is thrown outward from its origin. Default 0, which leaves the pieces in place." },
        spin: { type: "number", description: "Degrees of random rotation per shard. Default 0." },
        settle: { type: "boolean", description: "Tip each shard and drop it until its lowest point touches y=0. Default false." },
        tilt: { type: "number", description: "Degrees of random tip applied when settling, 0 to 85. Default 25." },
        cap: { type: "boolean", description: "Close each shard's cut faces. Default true." },
        dropRig: { type: "boolean", description: "Remove a rig on the source node before shattering." },
      },
      required: ["id"],
    },
  },
  {
    name: "meshwick_set_transform",
    description: "Move, rotate (degrees), or scale a node by id.",
    inputSchema: { type: "object", properties: { id: { type: "string" }, position: vec, rotation: vec, scale: vec }, required: ["id"] },
  },
  {
    name: "meshwick_update_geometry",
    description:
      "Resize an existing primitive in place without moving it. Pass only dimensions its shape uses: box/plane width, height, depth; sphere/icosa/dodeca and ring radius; cylinder radiusTop, radiusBottom, height (radius sets both); cone radius, height; torus radius, tube; capsule radius, length. Ring inner stays below radius. Values clamp to 0.02-24 meters. Kits, lathes, extrudes, lowpoly meshes, and imported models are rejected.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
        width: { type: "number", minimum: 0.02, maximum: 24 },
        height: { type: "number", minimum: 0.02, maximum: 24 },
        depth: { type: "number", minimum: 0.02, maximum: 24 },
        radius: { type: "number", minimum: 0.02, maximum: 24, description: "Cylinder alias sets both top and base radius." },
        radiusTop: { type: "number", minimum: 0.02, maximum: 24 },
        radiusBottom: { type: "number", minimum: 0.02, maximum: 24 },
        inner: { type: "number", minimum: 0.02, maximum: 24, description: "Ring inner radius." },
        tube: { type: "number", minimum: 0.02, maximum: 24, description: "Torus tube radius." },
        length: { type: "number", minimum: 0.02, maximum: 24, description: "Capsule length." },
      },
      required: ["id"],
    },
  },
  {
    name: "meshwick_texture_lab",
    description:
      "Export a matching PBR map set for a material: albedo, tangent-space normal, and packed metallic-roughness PNGs as data URLs. One tileable height field drives all three, so bumps line up across the maps. pattern defaults from texture (wood/planks to grain, stone, brick, metal to brushed, rust, cloth to weave, hex/circuit/scifi to plates, sand to speckle, and so on) and can be set explicitly. size is 64-512 (default 256) and drives the payload size; seed varies the pattern, bump scales the normal slope. The metallic-roughness map packs occlusion in R, roughness in G, and metalness in B. Pass id with apply true to set the albedo on that node's material and whiten its tint, or applyMaps true to set the normal and metallic-roughness slots as well; the viewport and GLB export sample them.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Node whose material supplies colours and receives the albedo when apply is true." },
        texture: { type: "string", enum: [...TEXTURES], description: "Procedural texture id to derive the maps from." },
        pattern: { type: "string", enum: [...LAB_PATTERNS], description: "Override the pattern family." },
        size: { type: "number", minimum: 64, maximum: 512, description: "Map size in pixels. Default 256." },
        seed: { type: "number", description: "Pattern variation, 0-9999. Default 0." },
        bump: { type: "number", minimum: 0, maximum: 4, description: "Normal-map slope multiplier. Default 1; 0 is flat." },
        roughness: { type: "number", minimum: 0, maximum: 1, description: "Base roughness. Defaults to the node material." },
        metalness: { type: "number", minimum: 0, maximum: 1, description: "Base metalness. Defaults to the node material." },
        color: { type: "string", description: "Base #rrggbb. Defaults to the node material colour." },
        accent: { type: "string", description: "Groove and highlight #rrggbb." },
        apply: { type: "boolean", description: "Set the albedo on the node material. Default false." },
        applyMaps: { type: "boolean", description: "Set the normal and metallic-roughness slots on the node material. Default false." },
      },
    },
  },
  {
    name: "meshwick_texture_recipe",
    description:
      "Build a tileable PBR set from an editable texture node graph instead of a fixed pattern. Nodes: noise (frequency, octaves), bricks (rows, columns, mortar), wood (rings, warp), weave (threads), blend (two children, mode mix/add/multiply/screen/min/max, amount), warp (one child, amount, frequency), levels (one child, low, high, gamma), blur (one child, radius), and ramp (one child plus colorA/colorB/optional colorC; must be the root). Every node can take seed. Pass preset to start from a Texture Lab family and resubmit the returned recipe with one node changed. Returns albedo, normal, and packed metallic-roughness PNGs; with id, apply true sets the albedo and applyMaps true sets normal and ORM too.",
    inputSchema: {
      type: "object",
      properties: {
        recipe: { type: "object", description: "Root ramp node, e.g. {op:'ramp', colorA:'#222222', colorB:'#dddddd', children:[{op:'noise', frequency:6, octaves:4}]}." },
        preset: { type: "string", enum: [...TEXTURE_RECIPE_PRESETS], description: "Starting recipe when recipe is omitted." },
        size: { type: "number", minimum: 64, maximum: 512, description: "Map size in pixels. Default 256." },
        seed: { type: "number", description: "Adds to every node seed; 0-9999." },
        bump: { type: "number", minimum: 0, maximum: 4, description: "Normal-map slope multiplier. Default 1." },
        roughness: { type: "number", minimum: 0, maximum: 1, description: "Base roughness. Defaults to the node material." },
        metalness: { type: "number", minimum: 0, maximum: 1, description: "Base metalness. Defaults to the node material." },
        id: { type: "string", description: "Node whose material receives maps when apply is true." },
        apply: { type: "boolean", description: "Set the albedo on the node material." },
        applyMaps: { type: "boolean", description: "Set normal and metallic-roughness slots too." },
      },
    },
  },
  {
    name: "meshwick_material_from_image",
    description:
      "Turn a PNG photo, scan, or generated surface image into a complete tileable PBR material: albedo, tangent-space normal, and packed metallic-roughness (R occlusion, G roughness, B metalness) PNGs as data URLs. The image is centre-cropped, cross-blended so the borders tile, optionally de-lit, then high-passed into a height field that drives the normal, cavity occlusion, and roughness. Alpha is ignored, so use an opaque surface image. size is 64-512 (default 256). Pass id with apply true to set all three map slots on that node's material and whiten its tint; omit apply to inspect the maps only.",
    inputSchema: {
      type: "object",
      properties: {
        image: { type: "string", description: "Source image as a PNG data URL (data:image/png;base64,...)." },
        id: { type: "string", description: "Node whose material receives the maps when apply is true." },
        apply: { type: "boolean", description: "Write albedo, normal, and metallic-roughness onto the node material. Default false." },
        size: { type: "number", minimum: 64, maximum: 512, description: "Output map size in pixels. Default 256." },
        seamless: { type: "boolean", description: "Cross-blend the borders so the maps tile. Default true." },
        delight: { type: "number", minimum: 0, maximum: 1, description: "Remove baked-in lighting gradients, 0-1. Default 0.6." },
        normalStrength: { type: "number", minimum: 0, maximum: 10, description: "Normal-map slope multiplier. Default 2." },
        roughness: { type: "number", minimum: 0, maximum: 1, description: "Base roughness. Default 0.7." },
        roughContrast: { type: "number", minimum: 0, maximum: 1, description: "How strongly luminance modulates roughness. Default 0.35." },
        metalness: { type: "number", minimum: 0, maximum: 1, description: "Flat metalness. Default 0." },
        brightness: { type: "number", minimum: 0.1, maximum: 3, description: "Albedo multiplier. Default 1." },
        heightDetail: { type: "number", minimum: 0, maximum: 3, description: "Fine-detail height multiplier. Default 1." },
      },
      required: ["image"],
    },
  },
  {
    name: "meshwick_repair",
    description:
      "Repair a lowpoly or character mesh in place: weld coincident vertices, drop degenerate and duplicate faces, prune faces on non-manifold edges, make winding consistent and each closed shell outward, fill small boundary loops, and drop unreferenced vertices. Returns a JSON report with before/after counts, holes filled or left open, and watertightness; run meshwick_validate afterwards for a clean check. Repair changes vertex order, so it refuses a rigged node unless dropRig is true. Primitives, kits, lathes, extrudes, and imported models have no editable poly mesh and are rejected.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
        weldTolerance: { type: "number", minimum: 0.0000001, maximum: 0.01, description: "Position weld tolerance in meters. Default 0.000001." },
        fillHoles: { type: "boolean", description: "Fill boundary loops up to maxHoleEdges. Default true." },
        maxHoleEdges: { type: "number", minimum: 3, maximum: 512, description: "Largest boundary loop to fill, in edges. Default 64." },
        minShellFaces: { type: "number", minimum: 0, maximum: 10000, description: "Drop connected shells with fewer faces than this. Default 0 (keep all)." },
        dropRig: { type: "boolean", description: "Allow repairing a rigged node and remove its rig. Default false." },
      },
      required: ["id"],
    },
  },
  {
    name: "meshwick_set_shading",
    description:
      "Set how a lowpoly or character mesh shades. flat keeps every triangle hard; smooth averages face normals across coincident positions; creased averages only faces within creaseAngle of each corner's own face, so curved surfaces stay smooth while box-like edges stay hard. The change is scene data, so it saves, exports in GLB, and previews immediately. Imported models and primitives keep their source shading.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
        shading: { type: "string", enum: [...SHADING_MODES], description: "Shading mode. Defaults to flat when never set." },
        creaseAngle: { type: "number", minimum: 1, maximum: 180, description: "Crease threshold in degrees for creased shading. Default 40." },
      },
      required: ["id", "shading"],
    },
  },
  {
    name: "meshwick_uv_project",
    description:
      "Project UVs onto a lowpoly, character, merged, or CSG mesh. box projects each triangle along its dominant normal, planar uses one axis, cylindrical wraps around Y, and spherical wraps longitude/latitude. density is texture tiles per meter (default 1). atlas groups triangles by their six dominant normals and packs them into a padded 3x2 page with no overlapping charts. UVs are stored per triangle corner and survive save, prefab, and GLB export; vertex order is unchanged, so rigs and painted weights survive.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
        mode: { type: "string", enum: [...UV_MODES], description: "Default box." },
        axis: { type: "string", enum: ["x", "y", "z"], description: "Planar projection axis, default y." },
        density: { type: "number", minimum: 0.05, maximum: 20, description: "Texture tiles per meter, default 1. Ignored by atlas." },
      },
      required: ["id"],
    },
  },
  {
    name: "meshwick_sdf",
    description:
      "Model with a declarative signed-distance tree and mesh it with Surface Nets or dual contouring. Primitives: sphere (radius), box (size), capsule (radius, height), cylinder (radius, height), torus (radius, tube). Booleans: union, subtract, intersect, smooth_union, smooth_subtract, smooth_intersect; smooth ops take smoothness. Modifiers: round (radius), shell (thickness), twist/bend (angle), taper (amount), displace (amount, frequency), mirror (axis x/y/z), repeat (spacing, count). Every node accepts position, rotation in degrees, and scale; children nest up to depth 6 and 48 nodes total. resolution is 8-40 (default 22); the result is a smooth-shaded lowpoly mesh and is rejected if it exceeds the scene triangle cap. mesher surface_nets (default) or dual_contouring; dual contouring fits vertices to the field's tangent planes, so boxes and creases keep sharper corners at the same resolution. seat true (default) puts the result on the ground.",
    inputSchema: {
      type: "object",
      properties: {
        tree: { type: "object", description: "Root SDF node, e.g. {op:'smooth_union', smoothness:0.2, children:[{op:'sphere', radius:0.5, position:[0,0.5,0]}, {op:'box', size:[1,0.5,1], position:[0,0.25,0]}]}." },
        resolution: { type: "integer", minimum: 8, maximum: 40, description: "Grid cells across the longest axis, default 22." },
        mesher: { type: "string", enum: ["surface_nets", "dual_contouring"], description: "Meshing backend. Surface Nets is the default; dual contouring preserves sharper creases at the same resolution." },
        seat: { type: "boolean", description: "Translate the result so its lowest point sits on y=0. Default true." },
        name: { type: "string" },
        material,
      },
      required: ["tree"],
    },
  },
  {
    name: "meshwick_snap_face",
    description:
      "Snap a node flush to a target node's nearest face, or to the ground. The node moves as a whole; rotation and scale are unchanged. target is a node id or \"ground\" (the default). face picks left/right/front/back/top/bottom in the target's own axes, so a rotated prop seats against its real oriented face plane rather than its world bounding box: right/left are its local X faces, top/bottom its local Y faces, and back/front its local Z faces. Omit face to use the nearest face the node is already outside of. gap leaves that much clear space along the face normal in meters, and align (default true) centres the node on the target face's other two axes.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
        target: { type: "string", description: "Node id, or \"ground\". Defaults to ground." },
        face: { type: "string", enum: ["left", "right", "front", "back", "top", "bottom"] },
        gap: { type: "number", minimum: -2, maximum: 2, description: "Clear space between the faces in meters. Default 0." },
        align: { type: "boolean", description: "Centre on the target face's other two axes. Default true." },
      },
      required: ["id"],
    },
  },
  {
    name: "meshwick_assembly_qa",
    description:
      "Check how an assembly fits together: per-part world bounds, size, and triangle count, which parts touch, which float (above ground and touching nothing), which sit below ground, and overlapping pairs with penetration depth. Uses oriented boxes and a 15-axis separating-axis test, so rotated parts are not misread as their AABB. Read-only, returns JSON. Scope with ids or group; tolerance is the contact distance in meters (0.001-0.5, default 0.01).",
    inputSchema: {
      type: "object",
      properties: {
        ids: { type: "array", items: { type: "string" }, description: "Nodes to check. Defaults to every visible node." },
        id: { type: "string" },
        group: { type: "string", description: "Check one group and its descendants." },
        tolerance: { type: "number", minimum: 0.001, maximum: 0.5, description: "Contact distance in meters. Default 0.01." },
      },
    },
  },
  {
    name: "meshwick_set_profile",
    description:
      "Draw or edit a CAD profile. Lathe points are [radius, height] from base to rim; extrude points are a closed [x, y] outline with optional holes. Omit id to create a new lathe or extrude node from the profile (preset picks its base shape, default vase/house); pass id to update that node in place, where omitted fields keep their current values and preset resets the outline. Points clamp to 12 m, 2-32 per outline, up to 4 holes of 3-32 points; depth 0.02-24 m, bevel 0-1 m, segments 3-96. Holes, depth, and bevel are extrude-only.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Existing lathe or extrude node to update. Omit to create a new node." },
        kind: { type: "string", enum: ["lathe", "extrude"], description: "Node kind for a new profile." },
        preset: { type: "string", enum: [...LATHES, ...EXTRUDES], description: "Base shape for a new node, or the outline to reset to when updating." },
        points: {
          type: "array",
          minItems: 2,
          maxItems: 32,
          items: { type: "array", items: { type: "number" }, minItems: 2, maxItems: 2 },
          description: "Lathe: [radius, height]. Extrude: closed [x, y].",
        },
        holes: {
          type: "array",
          maxItems: 4,
          items: {
            type: "array",
            minItems: 3,
            maxItems: 32,
            items: { type: "array", items: { type: "number" }, minItems: 2, maxItems: 2 },
          },
          description: "Closed cut-outs, extrude only.",
        },
        depth: { type: "number", minimum: 0.02, maximum: 24, description: "Extrusion depth in meters." },
        bevel: { type: "number", minimum: 0, maximum: 1, description: "Extrusion bevel in meters; 0 turns it off." },
        segments: { type: "number", minimum: 3, maximum: 96, description: "Lathe radial segments or extrude curve segments." },
        ...place,
      },
    },
  },
  {
    name: "meshwick_animate",
    description:
      "Set a keyframe on a node at a time in seconds. Transform properties are position, rotation (degrees), and scale; color and opacity animate the material. The value defaults to the node's current value. Transform tracks export to glTF; color and opacity preview in Meshwick. Set duration to change the clip length.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
        property: { type: "string", enum: [...ANIMATION_PROPERTIES] },
        time: { type: "number", description: "Seconds, clamped to the clip duration." },
        value: { description: "Vector for position/rotation/scale, number for opacity, or #rrggbb for color." },
        duration: { type: "number", description: "Optional clip length in seconds, 0.5 to 60." },
      },
      required: ["id", "property", "time"],
    },
  },
  {
    name: "meshwick_set_pivot",
    description: "Move the local point that rotation and scale happen around, without moving the mesh. Pivot is an offset from the node's base centre in meters. Center a door hinge, a chest lid, or a turntable this way.",
    inputSchema: { type: "object", properties: { id: { type: "string" }, pivot: vec }, required: ["id", "pivot"] },
  },
  {
    name: "meshwick_set_material",
    description:
      "Patch PBR, procedural texture, or shader on a node. emissive (#rrggbb) and emissiveIntensity (0-5) make a surface glow, and opacity (0.15-1) makes it transparent; both render in Meshwick and export to GLB. normalImage adds a tangent-space normal map with normalScale (0-4) strength, and metallicRoughnessImage adds a packed map (G roughness, B metalness); the albedo image slot stays in image. Imported models expose material slots; pass slot id or index to override one, or omit slot to override all. Untouched slots keep their original materials.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
        slot: { type: "string", description: "Imported material slot id, name, or zero-based index." },
        material,
      },
      required: ["id"],
    },
  },
  {
    name: "meshwick_set_shader",
    description: `Apply a game shader: ${SHADER_IDS.join(", ")}. Omit id to paint every mesh. For an imported model, this applies to all of its material slots. lit restores PBR.`,
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
        shader: { type: "string", enum: SHADER_IDS },
        speed: { type: "number" },
      },
      required: ["shader"],
    },
  },
  {
    name: "meshwick_camera",
    description:
      "Aim or zoom the viewport. distance is meters from target. zoom is a closeness multiplier (2 = twice as close). frame is iso, front, back, left, right, top, fit, or node (pass id). Then call meshwick_screenshot as its own request — not inside the same compose — to receive the JPEG.",
    inputSchema: {
      type: "object",
      properties: {
        frame: { type: "string", enum: ["iso", "front", "back", "left", "right", "top", "fit", "node"] },
        id: { type: "string", description: "Node to frame when frame is node." },
        target: vec,
        distance: { type: "number" },
        zoom: { type: "number" },
        yaw: { type: "number", description: "Degrees." },
        pitch: { type: "number", description: "Degrees. 4 is near the horizon, 86 is top-down." },
      },
    },
  },
  {
    name: "meshwick_screenshot",
    description:
      "Return a JPEG of the live viewport. The Meshwick tab must be open. Waits briefly for a frame newer than the last edit or meshwick_camera. Image bytes are in content[], not in the scene document.",
    inputSchema: { type: "object", properties: { fresh: { type: "boolean" } } },
  },
  {
    name: "meshwick_budget",
    description:
      "Check a prop or the whole scene against a triangle budget. Reports size in meters and warns when a game shader will export as flat base color. Pass id to measure one node, or group to measure a group subtree. maxTriangles defaults to 2000 for one mesh and 8000 for a scene.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string" }, group: { type: "string" }, maxTriangles: { type: "number" } },
    },
  },
  {
    name: "meshwick_turntable",
    description:
      "Photograph the live viewport from the front, right, back, and top. The Meshwick tab must be open. Call it on its own, not inside meshwick_compose. Pass id to frame one node. Four JPEGs come back in content[].",
    inputSchema: { type: "object", properties: { id: { type: "string" } } },
  },
  {
    name: "meshwick_rename",
    description: "Rename a node.",
    inputSchema: { type: "object", properties: { id: { type: "string" }, name: { type: "string" } }, required: ["id", "name"] },
  },
  {
    name: "meshwick_delete",
    description: "Delete nodes by id, ids, or a group id. Deleting a group removes its whole subtree, including nested child groups, and cleans up empty assemblies.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
        ids: { type: "array", items: { type: "string" } },
        group: { type: "string" },
      },
    },
  },
  {
    name: "meshwick_group",
    description:
      "Group two or more nodes or groups into a named assembly. Pass parent to nest under an existing group; a subset selected inside a group is inferred as its child. Cycles, depth 8, and 24 groups are enforced. Returns the group id.",
    inputSchema: {
      type: "object",
      properties: {
        ids: { type: "array", items: { type: "string" } },
        id: { type: "string" },
        name: { type: "string" },
        parent: { type: "string", description: "Optional parent group id for nesting." },
      },
    },
  },
  {
    name: "meshwick_ungroup",
    description: "Dissolve one group without deleting its meshes. Child groups and direct meshes move up to its parent.",
    inputSchema: { type: "object", properties: { id: { type: "string" }, group: { type: "string" } } },
  },
  {
    name: "meshwick_create_lod",
    description:
      "Combine two or more existing meshes into a named LOD set. The first node is Highest; later nodes switch in at increasing camera distances. Meshwick previews one level at a time and GLB export uses an MSFT_lod chain. Nodes stay editable and keep their own materials.",
    inputSchema: {
      type: "object",
      properties: {
        ids: { type: "array", items: { type: "string" }, minItems: 2, maxItems: MAX_LOD_LEVELS, description: "Highest to lowest detail." },
        name: { type: "string" },
        distances: { type: "array", items: { type: "number" }, description: `Start distances in meters. The first level is always 0. Defaults step by object size.` },
        levelNames: { type: "array", items: { type: "string" }, description: "Optional labels such as High, Medium, Low." },
      },
      required: ["ids"],
    },
  },
  {
    name: "meshwick_auto_lod",
    description:
      "Generate an LOD set from one lowpoly or custom mesh. The source stays the highest-detail level; each extra level is a copy at the same transform and material with a decimated mesh. Default ratios halve detail at each step. Distances, level names, and ratios are optional. Rigged meshes are rejected because decimation drops painted weights.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Source mesh node id." },
        levels: { type: "integer", minimum: 2, maximum: MAX_LOD_LEVELS, description: "Total levels including the source. Default 3." },
        ratios: {
          type: "array",
          items: { type: "number", minimum: 0.02, maximum: 0.98 },
          description: `Triangle ratio for each generated level, highest to lowest. Default ${[0.5, 0.25, 0.12, 0.06, 0.03].slice(0, MAX_LOD_LEVELS - 1).join(", ")}.`,
        },
        distances: { type: "array", items: { type: "number" }, description: "Start distances in meters. The source is always 0." },
        levelNames: { type: "array", items: { type: "string" }, description: "Optional labels such as High, Medium, Low." },
        name: { type: "string", description: "LOD set name. Defaults to the source name plus LOD." },
      },
      required: ["id"],
    },
  },
  {
    name: "meshwick_update_lod",
    description: "Rename an LOD set or update the name and start distance of its levels. Pass nodeId for each level in levels.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
        name: { type: "string" },
        levels: {
          type: "array",
          items: {
            type: "object",
            properties: { nodeId: { type: "string" }, name: { type: "string" }, distance: { type: "number", description: "Meters from camera, 0 to 40." } },
            required: ["nodeId"],
          },
        },
      },
      required: ["id"],
    },
  },
  {
    name: "meshwick_delete_lod",
    description: "Unlink an LOD set without deleting its meshes. Every level becomes an ordinary mesh again.",
    inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
  },
  {
    name: "meshwick_rig",
    description:
      "Create or replace an armature on one mesh node, or remove it with remove:true. Without template, Meshwick builds a vertical chain with automatic nearest-bone weights; 2-12 bones, default 3. template humanoid (11 branched bones) or quadruped (12 bones, four legs) fits a branched skeleton to the mesh's local bounds and reuses the same automatic weights and weight brush. Imported GLB/OBJ models are supported: their hierarchy is merged into one skinned geometry that keeps its material slots. Multi-part kits and planes cannot be bound. Use meshwick_pose to rotate bones and key poses, or meshwick_pose_preset for idle, walk, run, and wave rest poses.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Mesh node id." },
        template: { type: "string", enum: [...RIG_TEMPLATES], description: "Branched template fitted to the mesh bounds. Omit for a vertical chain." },
        bones: { type: "integer", minimum: 2, maximum: MAX_RIG_BONES, description: "Chain length, default 3. Ignored when template is set." },
        name: { type: "string" },
        remove: { type: "boolean", description: "Remove the rig and leave the mesh unskinned." },
      },
      required: ["id"],
    },
  },
  {
    name: "meshwick_pose_preset",
    description:
      "Apply a rest-pose preset to a humanoid, quadruped, or character rig: idle, walk, run, or wave. Bones with template ids are rotated together and existing pose keys are cleared, leaving a static pose that can be keyed or exported. Returns an error when the rig has none of the preset's bones.",
    inputSchema: {
      type: "object",
      properties: {
        rig: { type: "string", description: "Rig id. Alternatively pass the rigged node id." },
        id: { type: "string", description: "Rigged node id when rig is omitted." },
        preset: { type: "string", enum: [...POSE_PRESETS] },
      },
      required: ["preset"],
    },
  },
  {
    name: "meshwick_pose",
    description:
      "Rotate one rig bone in local Euler degrees. Pass time to upsert a pose key at that second and create bone animation in the GLB; omit time to set the rest rotation. Bone accepts its id, name, or zero-based index.",
    inputSchema: {
      type: "object",
      properties: {
        rig: { type: "string", description: "Rig id. Alternatively pass the rigged node id." },
        id: { type: "string", description: "Rigged node id when rig is omitted." },
        bone: { description: "Bone id, name, or zero-based index." },
        rotation: vec,
        time: { type: "number", description: "Seconds; clamped to the scene duration. Omit for a rest pose change." },
      },
      required: ["bone", "rotation"],
    },
  },
  {
    name: "meshwick_transform_nodes",
    description:
      "Move, rotate around Y, or scale a selection or an entire group subtree as one unit. Deltas apply around the selection pivot, which defaults to the average member position.",
    inputSchema: {
      type: "object",
      properties: {
        ids: { type: "array", items: { type: "string" } },
        id: { type: "string" },
        group: { type: "string" },
        offset: vec,
        rotateY: { type: "number", description: "Degrees around the pivot's Y axis." },
        scaleBy: { type: "number", description: "Uniform scale factor, 0.05 to 20." },
        pivot: { ...vec, description: "Optional pivot in meters. Defaults to the average member position." },
      },
    },
  },
  {
    name: "meshwick_duplicate",
    description: "Duplicate a node. Optional offset [x,y,z].",
    inputSchema: { type: "object", properties: { id: { type: "string" }, offset: vec }, required: ["id"] },
  },
  {
    name: "meshwick_repeat",
    description:
      "Clone a node into a line, grid, or ring. Good for fences, crate stacks, colonnades, and tree rings. Copies inherit material, params, and mesh data.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
        count: { type: "integer", minimum: 1, maximum: 24, description: "Copies to add, not counting the original." },
        mode: { type: "string", enum: ["line", "grid", "ring"], description: "Defaults to line." },
        axis: { type: "string", enum: ["x", "z"], description: "Line direction. Defaults to x." },
        spacing: { type: "number", description: "Meters between copies. Defaults to the node width + 0.3." },
        columns: { type: "integer", minimum: 1, maximum: 12, description: "Grid columns. Defaults to a near-square grid." },
        radius: { type: "number", description: "Ring radius in meters. Defaults from the node size." },
        faceCenter: { type: "boolean", description: "Ring copies turn to face the original. Defaults to true." },
      },
      required: ["id"],
    },
  },
  {
    name: "meshwick_ground",
    description: "Drop nodes so their base sits at y=0 (or a given y). Omit id and ids to settle every visible mesh.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
        ids: { type: "array", items: { type: "string" } },
        y: { type: "number", description: "Ground height in meters. Defaults to 0." },
      },
    },
  },
  {
    name: "meshwick_add_light",
    description: "Add a point light. Keep intensity modest (4-12) and distance under 10.",
    inputSchema: {
      type: "object",
      properties: { color: { type: "string" }, intensity: { type: "number" }, distance: { type: "number" }, position: vec },
    },
  },
  {
    name: "meshwick_recipe",
    description: `Drop a full layout: ${RECIPES.join(", ")}.`,
    inputSchema: {
      type: "object",
      properties: {
        recipe: { enum: [...RECIPES] },
        replace: { type: "boolean" },
        origin: vec,
        environment: { enum: [...ENVIRONMENTS] },
      },
      required: ["recipe"],
    },
  },
  {
    name: "meshwick_compose",
    description: "Apply up to 24 tool calls in order as one transaction. If any step fails, the scene is restored and nothing is committed. Pass scene to stay stateless. Set replace true to clear first only when the whole batch succeeds. Do not put screenshots or project save/load inside compose.",
    inputSchema: {
      type: "object",
      properties: {
        scene: { type: "object" },
        replace: { type: "boolean" },
        name: { type: "string" },
        operations: { type: "array", items: { type: "object" } },
      },
      required: ["operations"],
    },
  },
  {
    name: "meshwick_save_project",
    description: "Save the current scene to server storage. Pass id to overwrite a project, or omit it to create one.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string" }, name: { type: "string" }, scene: { type: "object" } },
    },
  },
  {
    name: "meshwick_list_projects",
    description: "List saved server projects with node counts and update times.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "meshwick_load_project",
    description: "Load a saved project into the session and the open studio by id.",
    inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
  },
  {
    name: "meshwick_delete_project",
    description: "Delete a saved project by id.",
    inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
  },
  {
    name: "meshwick_list_assets",
    description: "List the user's browser-local prefab library. Requires the Meshwick tab to be open so it can sync. Optionally filter by tag.",
    inputSchema: { type: "object", properties: { tag: { type: "string" } } },
  },
  {
    name: "meshwick_save_asset",
    description: "Save selected meshes, a group subtree, or the whole scene as a reusable prefab in the user's local library. Omit ids and group to save the whole scene. Returns an asset id for meshwick_add_asset. thumbnail optionally attaches a small data:image preview (at most 48 KB); the studio fills it from the viewport for saves made in the UI. Requires the Meshwick tab to be open.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string" },
        ids: { type: "array", items: { type: "string" } },
        id: { type: "string", description: "A single node id; ids may be used instead." },
        group: { type: "string" },
        description: { type: "string" },
        tags: { type: "array", items: { type: "string" } },
        thumbnail: { type: "string", description: "Optional data:image/jpeg|png|webp preview, at most 48 KB." },
      },
      required: ["name"],
    },
  },
  {
    name: "meshwick_add_asset",
    description: "Place a prefab from the user's local library. Position is the placed asset's base center; it defaults to the origin. Requires the Meshwick tab to be open.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
        position: vec,
      },
      required: ["id"],
    },
  },
  {
    name: "meshwick_delete_asset",
    description: "Delete a prefab from the user's local library by id. Requires the Meshwick tab to be open.",
    inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
  },
];

/**
 * Strict function-calling clients (Gemini, OpenAI strict mode) reject an `enum`
 * with no `type`. Fill it in from the enum values so every host accepts the list.
 */
function normalizeSchema(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(normalizeSchema);
  if (!node || typeof node !== "object") return node;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node)) out[key] = key === "enum" ? value : normalizeSchema(value);
  if (Array.isArray(out.enum) && out.enum.length && out.type === undefined) {
    const kinds = new Set(out.enum.map((value) => typeof value));
    if (kinds.size === 1) {
      const [kind] = [...kinds];
      out.type = kind === "number" ? "number" : kind === "boolean" ? "boolean" : "string";
    }
  }
  return out;
}

export const TOOLS: ToolSpec[] = RAW_TOOLS.map((tool) => ({ ...tool, inputSchema: normalizeSchema(tool.inputSchema) as Record<string, unknown> }));

/** Tools that never change the scene. Everything else is treated as a mutation, so a new tool syncs to the open studio by default. */
export const READ_ONLY_TOOL_NAMES: ReadonlySet<string> = new Set([
  "meshwick_get_scene",
  "meshwick_assembly_qa",
  "meshwick_activity",
  "meshwick_stats",
  "meshwick_validate",
  "meshwick_check",
  "meshwick_bake_impostor",
  "meshwick_silhouette",
  "meshwick_budget",
  "meshwick_screenshot",
  "meshwick_turntable",
  "meshwick_list_projects",
  "meshwick_list_assets",
]);

/** Tools that only add things and never overwrite or remove existing work. */
const ADDITIVE_TOOL_NAMES: ReadonlySet<string> = new Set([
  "meshwick_add_primitive",
  "meshwick_add_kit",
  "meshwick_add_lathe",
  "meshwick_add_extrude",
  "meshwick_add_lowpoly",
  "meshwick_add_character",
  "meshwick_gear",
  "meshwick_rope",
  "meshwick_png_3d",
  "meshwick_scatter",
  "meshwick_path_array",
  "meshwick_drape",
  "meshwick_collision",
  "meshwick_duplicate",
  "meshwick_repeat",
  "meshwick_add_light",
  "meshwick_group",
  "meshwick_create_lod",
  "meshwick_auto_lod",
  "meshwick_save_asset",
  "meshwick_add_asset",
]);

/** Calling again with the same arguments leaves the result unchanged. */
const IDEMPOTENT_TOOL_NAMES: ReadonlySet<string> = new Set([
  "meshwick_load_scene",
  "meshwick_clear",
  "meshwick_set_environment",
  "meshwick_set_transform",
  "meshwick_update_geometry",
  "meshwick_set_pivot",
  "meshwick_set_material",
  "meshwick_material_from_image",
  "meshwick_repair",
  "meshwick_set_shading",
  "meshwick_pose_preset",
  "meshwick_uv_project",
  "meshwick_set_shader",
  "meshwick_camera",
  "meshwick_rename",
  "meshwick_ground",
  "meshwick_delete",
  "meshwick_delete_lod",
  "meshwick_delete_asset",
  "meshwick_load_project",
  "meshwick_delete_project",
]);

/** MCP tool annotations so hosts can decide when to ask the user before running a tool. */
export function toolAnnotations(name: string): Record<string, boolean> {
  if (READ_ONLY_TOOL_NAMES.has(name)) return { readOnlyHint: true, openWorldHint: false };
  return {
    readOnlyHint: false,
    destructiveHint: !ADDITIVE_TOOL_NAMES.has(name),
    idempotentHint: IDEMPOTENT_TOOL_NAMES.has(name),
    openWorldHint: false,
  };
}

/** "meshwick_add_primitive" -> "Add primitive". */
export function toolTitle(name: string): string {
  const words = name.replace(/^meshwick_/, "").replace(/_/g, " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : name;
}

export const SERVER_INSTRUCTIONS = [
  "Meshwick is a browser 3D blockout studio. Tools build a scene document of kits, lowpoly meshes, primitives, lathes, extrudes, PBR materials, procedural textures, and game shaders.",
  "Y is up. Units are meters. Node position is the base center on the ground (y=0). Keep layouts inside x/z -6..6 and prefer yaw-only rotation.",
  "Prefer meshwick_add_lowpoly when the brief asks for lowpoly or faceted models, meshwick_add_kit for quick props, and meshwick_recipe for a whole layout. Use meshwick_repeat for rows, grids, and rings and meshwick_ground to settle a blockout on y=0. Groups are nested logical assemblies: meshwick_group makes one, optionally under a parent, and a selected subset inside a group becomes a child assembly; meshwick_transform_nodes moves, rotates, or scales a whole subtree as a unit, and meshwick_ungroup dissolves one group while promoting its children. Mutations update the session; when the URL carries ?session=<id> from the Meshwick Wire pane, edits appear in the open studio live. Otherwise pass arguments.scene on every mutating call so it is stateless; structuredContent.scene is the next document.",
  "Use meshwick_update_geometry to resize a primitive in place; it updates width/height/depth/radius/top/base/inner/tube/length without moving the node. Use meshwick_set_profile to draw a lathe silhouette or an extruded outline with holes, depth, and bevel; the same profile renders in the studio Sketch panel.",
  "meshwick_snap_face seats a node flush to another node's face or to the ground, keeping its rotation and scale; meshwick_assembly_qa reports floating parts, overlapping oriented boxes, and per-part bounds without changing the scene.",
  "meshwick_texture_lab exports albedo, tangent-space normal, and packed metallic-roughness (R occlusion, G roughness, B metalness) PNGs for a material without a canvas, plus enough options to match the procedural texture. Pass apply with an id to use the albedo in the scene.",
  "Every MCP session records recent tool calls. meshwick/pull returns activity summaries, meshwick_activity lists them, and meshwick_revert_activity restores the scene before a recorded call when its bounded snapshot is still retained.",
  "Textures are procedural ids (wood, planks, stone, brick, metal, rust, cloth, clay, hex, sand, moss, lava, stripes), not image files.",
  "Imported GLB/OBJ nodes expose materialSlots with id, name, color, and an optional override. Pass slot to meshwick_set_material to replace one imported material; untouched slots keep the source material. Slot overrides export as separate glTF materials.",
  "LOD sets combine existing meshes into distance-switched detail levels: meshwick_create_lod takes ids ordered highest to lowest and optional distances in meters, while meshwick_auto_lod decimates one unrigged lowpoly or custom mesh into a whole set with the source as the highest level. Meshwick renders one active level, selecting a level previews it, and GLB export writes an MSFT_lod chain. meshwick_update_lod tunes names/distances; meshwick_delete_lod unlinks without deleting meshes.",
  "meshwick_add_character builds a finished procedural humanoid - helmet, goggles, chest rig, pouches, pack, boots, slung rifle - as one vertex-coloured skinned mesh with an 11-bone armature, ready to pose and animate. Use it instead of stacking boxes when the brief asks for a person, soldier, guard, or other humanoid.",
  "meshwick_png_3d turns a PNG data URL into a vertex-coloured mesh: relief, flat, smooth, bevel, balloon, voxel, voxel-stack, contour, lowpoly, and origami modes, with alpha cutting, erosion, resolution, size, thickness, balloon inflate, seam crinkles, membrane weld, smoothing, bevel width, decimation, and palette snapping. Pass one of the five bundled presets to skip the image argument. Voxel modes greedily merge same-height, same-colour runs so dense grids stay in budget. It decodes PNG itself, so pass a data URL (data:image/png;base64,...) rather than a file path.",
  "meshwick_displace applies a PNG height field to an existing mesh along its normals or up Y (planar XZ projection, amount in metres); alpha masks the height by default so a cut-out PNG leaves its background flat, and mask false restores full-rectangle displacement. meshwick_image_mask stores a PNG alpha silhouette as a per-vertex sculpt mask (soft or thresholded, optionally inverted); later sculpt ops move only free vertices, and clear true removes it. meshwick_palette snaps vertex colours to a hex palette with optional dithering. All keep vertex order, so rigs and painted weights survive.",
  "meshwick_bake_impostor rasterizes eight yaw views into a 4x2 RGBA sprite sheet and returns a PNG data URL, with vertex colours and flat shading, without needing the viewport. meshwick_joint_fill appends bone-pinned spheres at rig joints to hide rigid-weight gaps; caps are skinned to their bone so they follow the pose and can target all bones or one. meshwick_silhouette projects a mesh at 0/45/90 degrees, reports its width-by-height profile, and flags primitive-looking box, disc, cone, jagged, or asymmetric silhouettes as JSON without rendering. meshwick_paint_rule writes vertex colours in place from height, slope, seeded noise, or per-vertex variation, blending two hex colours, and sets the material tint to white so the paint shows true. meshwick_collision derives a translucent box, convex hull, or capsule proxy from a mesh and keeps the source node; proxies are for physics and occlusion, not rendering. meshwick_stats reports counts, bounds, volume, area, watertightness, genus, and connected components, while meshwick_validate lists open edges, non-manifold edges, degenerate faces, duplicate or unreferenced vertices, and NaN positions; both are read-only and return JSON. meshwick_check runs a contract on one mesh (max triangles, watertightness, ground contact, size tolerance, min wall) and returns pass/fail checks with the measured minimum wall. meshwick_boolean performs CSG union, subtract, and intersect on two world-space meshes and replaces them with one node (keepInputs keeps the sources); engine auto uses the exact Manifold kernel first and falls back to BSP, while bsp forces the old path. meshwick_attach bakes a prop into a rig bone socket at a sampled pose, with bone-local offset and rotation; it is static placement that keeps export and undo simple, not a live parent link. meshwick_erode weathers a terrain mesh in place with talus relaxation and flow-accumulation channel carving; it only moves heights, so topology and XZ layout are untouched. meshwick_drape simulates a mass-spring cloth sheet falling onto a target mesh and adds the settled cloth as a new node; collision is a vertical height field, so it drapes over tops but not under overhangs. meshwick_path_array repeats meshes evenly along a polyline, optionally smoothed with Catmull-Rom, aligned to the tangent, and tapered toward the end. meshwick_scatter places seeded copies of one or more meshes across a disc, with jittered yaw and scale, for forests, rubble fields, and crowds. meshwick_gear builds toothed gears (spur, bevel, rack), a closed chain loop, and an optional bore, and meshwick_rope sweeps a tube between two points with sag and twist. Both return one seated mesh, ready to place and duplicate.",
  "meshwick_explode splits one mesh into loose pieces by connected islands or by individual faces, with a repeatable outward distance. meshwick_merge welds two or more meshes back into one, baking their transforms, so an exploded diagram can be reassembled without rebuilding it.",
  "meshwick_sculpt reshapes an existing lowpoly or character mesh in place: subdivide, smooth, inflate or deflate, bend, taper, twist, spherify, crumple, melt, hammer, decimate, solidify, and flatten. Melt can resolidify into a sealed shell with resolidify and thickness. Hammer accepts at, radius, and spray (1-12 tetra shards thrown from the strike). Rigs survive every op; subdivide, decimate, solidify, and melt with resolidify rebuild the vertex order, so painted weights and any image mask reset.",
  "meshwick_cut slices one mesh into two capped pieces along a plane, and meshwick_shatter breaks it into 2-12 shards with radial, slab, or voronoi cells; spread and spin throw and turn the shards so a break reads as debris. Both replace the source node with transformed copies that keep its material, rotation, scale, and vertex colours; pass dropRig to fracture a rigged character, which discards its rig.",
  "Rigging binds one mesh node (built-in or imported) to an automatic vertical bone chain: meshwick_rig chooses 2-12 bones. Imported GLB/OBJ models are skinned by merging their hierarchy into one geometry, while kits and planes are not riggable. meshwick_pose rotates a bone by id/name/index; pass time to create a pose key and bone animation, or omit time for a rest pose. GLB export carries the skinned mesh, skeleton, vertex colours, and quaternion bone tracks.",
  "meshwick_animate keys node transforms and material color or opacity at a time in seconds. Add at least two keys at different times for motion. Transform tracks export in the glTF; material tracks preview in Meshwick. The timeline in the Inspector plays and scrubs the clip.",
  `Game shaders (material.shader or meshwick_set_shader): ${SHADER_IDS.filter((id) => id !== "lit").join(", ")}. lit is ordinary PBR.`,
  "meshwick_budget reports triangles, meter size, and whether a shader will survive glTF. meshwick_turntable returns four JPEGs (front, right, back, top) while the Meshwick tab is open. Call meshwick_screenshot or meshwick_turntable on their own, not inside meshwick_compose. Failures come back with isError true and a plain reason. Persist work with meshwick_save_project and restore it with meshwick_load_project; meshwick_list_projects shows saved ids.",
  "The user's local prefab library is available through meshwick_list_assets, meshwick_save_asset, meshwick_add_asset, and meshwick_delete_asset. Save a selection or the whole scene as a reusable asset, then place copies with meshwick_add_asset. Assets live in the open Meshwick tab IndexedDB and sync to this session; keep the tab open. meshwick://assets returns the current library summaries.",
].join(" ");
