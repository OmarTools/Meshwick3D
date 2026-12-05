import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Edges, Grid, OrbitControls, TransformControls } from "@react-three/drei";
import * as THREE from "three";
import { sampleNode } from "@/lib/meshwick/animation";
import { localBox, nodeWorldBox } from "@/lib/meshwick/bounds";
import { sameCamera } from "@/lib/meshwick/camera";
import { cloneModel, loadModelSource } from "@/lib/meshwick/import-model";
import { kitParts } from "@/lib/meshwick/kits";
import { linearizeColors, lowpolyMesh } from "@/lib/meshwick/lowpoly";
import { shadeMesh } from "@/lib/meshwick/shading";
import { COPPER, ENV_LOOK } from "@/lib/meshwick/look";
import { roleStyle, type Role } from "@/lib/meshwick/materials";
import { withPivot, worldPivot } from "@/lib/meshwick/pivot";
import { latheProfile } from "@/lib/meshwick/profiles";
import { canRigNode } from "@/lib/meshwick/rigging";
import { shaderMeta } from "@/lib/meshwick/shaders";
import { useMeshwick, type Gizmo, type WeightPreview } from "@/lib/meshwick/store";
import { findRigForNode, lodLevelForDistance, type CameraDoc, type ImportedModel, type MaterialSpec, type ModelMaterialSlot, type SceneLod, type SceneLodInfo, type SceneNode, type SceneRig, type TextureKind, type Vec3 } from "@/lib/meshwick/types";
import { publishFrame, registerViewport } from "./capture";
import { setExportRoot } from "./export-scene";
import { createGameMaterial, gameTime, retint } from "./game-shader";
import { buildExtrude } from "./geometries";
import { createModelSlotMaterial } from "./model-materials";
import { RiggedBody } from "./rigged-body";
import { textureFor } from "./textures";

const DEG = Math.PI / 180;
const profiles = new Map<string, THREE.Vector2[]>();
let applyingCam = false;

function nodeMatrix(node: Pick<SceneNode, "position" | "rotation" | "scale" | "pivot">): THREE.Matrix4 {
  const p = node.pivot;
  const matrix = new THREE.Matrix4().compose(
    new THREE.Vector3(node.position[0] + p[0], node.position[1] + p[1], node.position[2] + p[2]),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(node.rotation[0] * DEG, node.rotation[1] * DEG, node.rotation[2] * DEG, "XYZ")),
    new THREE.Vector3(node.scale[0], node.scale[1], node.scale[2]),
  );
  return matrix.multiply(new THREE.Matrix4().makeTranslation(-p[0], -p[1], -p[2]));
}

function transformFromMatrix(matrix: THREE.Matrix4, pivot: Vec3): { position: Vec3; rotation: Vec3; scale: Vec3 } {
  const decomposed = matrix.clone().multiply(new THREE.Matrix4().makeTranslation(pivot[0], pivot[1], pivot[2]));
  const position = new THREE.Vector3();
  const quaternion = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  decomposed.decompose(position, quaternion, scale);
  const euler = new THREE.Euler().setFromQuaternion(quaternion, "XYZ");
  const num = (value: number) => Math.round(value * 1000) / 1000;
  const deg = (value: number) => Math.round(((value * 180) / Math.PI) * 10) / 10;
  return {
    position: [num(position.x - pivot[0]), num(position.y - pivot[1]), num(position.z - pivot[2])],
    rotation: [deg(euler.x), deg(euler.y), deg(euler.z)],
    scale: [num(scale.x), num(scale.y), num(scale.z)],
  };
}

function useModelRoot(model: ImportedModel | undefined) {
  const [root, setRoot] = useState<THREE.Group | null>(null);
  const [failed, setFailed] = useState(false);
  const source = model?.source;
  const format = model?.format;
  useEffect(() => {
    let alive = true;
    setRoot(null);
    setFailed(false);
    if (!source || !format) return;
    void loadModelSource(source, format)
      .then((loaded) => {
        if (alive) setRoot(cloneModel(loaded.root));
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [source, format]);
  return { root, failed };
}

function applyModelMaterialSlots(root: THREE.Group, slots: readonly ModelMaterialSlot[]): () => void {
  if (!slots.some((slot) => slot.override)) return () => {};
  const slotIndex = new Map<THREE.Material, number>();
  const overrides = new Map<number, THREE.Material>();
  const created: THREE.Material[] = [];
  const swaps: Array<{ mesh: THREE.Mesh; previous: THREE.Material | THREE.Material[] }> = [];

  const overrideFor = (index: number, original: THREE.Material): THREE.Material => {
    const spec = slots[index]?.override;
    if (!spec) return original;
    const existing = overrides.get(index);
    if (existing) return existing;
    const material = createModelSlotMaterial(spec, slots[index].name, original.side);
    overrides.set(index, material);
    created.push(material);
    return material;
  };

  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;
    const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const next = list.map((material) => {
      let index = slotIndex.get(material);
      if (index === undefined) {
        index = slotIndex.size;
        slotIndex.set(material, index);
      }
      return overrideFor(index, material);
    });
    if (next.some((material, index) => material !== list[index])) {
      swaps.push({ mesh, previous: mesh.material });
      mesh.material = Array.isArray(mesh.material) ? next : next[0];
    }
  });

  return () => {
    for (const swap of swaps) {
      const current = Array.isArray(swap.mesh.material) ? swap.mesh.material : [swap.mesh.material];
      swap.mesh.material = swap.previous;
      for (const material of current) if (created.includes(material)) material.dispose();
    }
  };
}

function SelectionEdges({ threshold = 20 }: { threshold?: number }) {
  return <Edges color={COPPER} threshold={threshold} userData={{ meshwickHelper: true }} />;
}

function ModelSelection({ node }: { node: SceneNode }) {
  const box = localBox(node);
  const size: [number, number, number] = [
    Math.max(0.01, box.max[0] - box.min[0]),
    Math.max(0.01, box.max[1] - box.min[1]),
    Math.max(0.01, box.max[2] - box.min[2]),
  ];
  const center: [number, number, number] = [
    (box.min[0] + box.max[0]) / 2,
    (box.min[1] + box.max[1]) / 2,
    (box.min[2] + box.max[2]) / 2,
  ];
  return (
    <mesh position={center} raycast={() => {}}>
      <boxGeometry args={size} />
      <meshBasicMaterial visible={false} />
      <SelectionEdges />
    </mesh>
  );
}

function ModelBody({ node, selected }: { node: SceneNode; selected: boolean }) {
  const { root, failed } = useModelRoot(node.model);
  const slots = node.model?.materialSlots;
  useEffect(() => {
    if (!root) return;
    return applyModelMaterialSlots(root, slots ?? []);
  }, [root, slots]);
  const box = localBox(node);
  const size: [number, number, number] = [
    Math.max(0.01, box.max[0] - box.min[0]),
    Math.max(0.01, box.max[1] - box.min[1]),
    Math.max(0.01, box.max[2] - box.min[2]),
  ];
  const center: [number, number, number] = [
    (box.min[0] + box.max[0]) / 2,
    (box.min[1] + box.max[1]) / 2,
    (box.min[2] + box.max[2]) / 2,
  ];
  return (
    <>
      {root ? (
        <primitive object={root} />
      ) : (
        <mesh position={center} raycast={() => {}}>
          <boxGeometry args={size} />
          <meshBasicMaterial color={failed ? "#d1584e" : COPPER} wireframe transparent opacity={0.55} />
        </mesh>
      )}
      {selected && <ModelSelection node={node} />}
    </>
  );
}

function profile(preset: string) {
  let cached = profiles.get(preset);
  if (!cached) {
    cached = latheProfile(preset).map(([x, y]) => new THREE.Vector2(x, y));
    profiles.set(preset, cached);
  }
  return cached;
}

function useProcMap(kind: TextureKind, scale: number) {
  return useMemo(() => (kind === "none" ? null : textureFor(kind, scale)), [kind, scale]);
}

/** Loads a data-URL albedo and applies the node's UV tiling. */
function useLoadedMap(image: string, spec: MaterialSpec, srgb: boolean): THREE.Texture | null {
  const [texture, setTexture] = useState<THREE.Texture | null>(null);
  useEffect(() => {
    if (!image) {
      setTexture(null);
      return;
    }
    let alive = true;
    new THREE.TextureLoader().load(
      image,
      (next) => {
        if (!alive) {
          next.dispose();
          return;
        }
        next.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        next.wrapS = THREE.RepeatWrapping;
        next.wrapT = THREE.RepeatWrapping;
        next.anisotropy = 8;
        setTexture(next);
      },
      undefined,
      () => {
        if (alive) setTexture(null);
      },
    );
    return () => {
      alive = false;
    };
  }, [image, srgb]);
  useEffect(() => {
    if (!texture) return;
    texture.center.set(0.5, 0.5);
    texture.repeat.set(spec.uvScale[0], spec.uvScale[1]);
    texture.offset.set(spec.uvOffset[0], spec.uvOffset[1]);
    texture.rotation = spec.uvRotation * DEG;
    texture.needsUpdate = true;
  }, [texture, spec.uvScale, spec.uvOffset, spec.uvRotation]);
  useEffect(() => () => texture?.dispose(), [texture]);
  return texture;
}

function Pbr({
  spec,
  role,
  wire,
  doubleSide,
  vertexColors,
}: {
  spec: MaterialSpec;
  role: Role;
  wire: boolean;
  doubleSide?: boolean;
  vertexColors?: boolean;
}) {
  const style = roleStyle(role, spec);
  const procMap = useProcMap(style.texture, spec.textureScale);
  const imageMap = useLoadedMap(spec.image, spec, true);
  const normalMap = useLoadedMap(spec.normalImage, spec, false);
  const packedMap = useLoadedMap(spec.metallicRoughnessImage, spec, false);
  const normalScale = useMemo(() => new THREE.Vector2(spec.normalScale, spec.normalScale), [spec.normalScale]);
  const map = imageMap ?? procMap;
  return (
    <meshStandardMaterial
      color={imageMap ? "#ffffff" : style.color}
      map={map ?? undefined}
      normalMap={normalMap ?? undefined}
      normalScale={normalScale}
      roughnessMap={packedMap ?? undefined}
      metalnessMap={packedMap ?? undefined}
      metalness={packedMap ? 1 : style.metalness}
      roughness={packedMap ? 1 : style.roughness}
      emissive={style.emissive}
      emissiveIntensity={style.emissiveIntensity}
      vertexColors={Boolean(vertexColors)}
      wireframe={wire || spec.wireframe}
      transparent={spec.opacity < 0.995}
      opacity={spec.opacity}
      side={doubleSide || spec.opacity < 0.995 ? THREE.DoubleSide : THREE.FrontSide}
    />
  );
}

function GameShade({ spec, role }: { spec: MaterialSpec; role: Role }) {
  const style = roleStyle(role, spec);
  const accent = spec.accent || style.color;
  const material = useMemo(() => createGameMaterial(spec.shader), [spec.shader]);
  useLayoutEffect(() => {
    retint(material, spec.shader, style.color, accent, spec.opacity);
  }, [material, spec.shader, spec.opacity, style.color, accent]);
  useEffect(() => () => material.dispose(), [material]);
  return <primitive object={material} attach="material" />;
}

let uvChecker: THREE.DataTexture | null = null;

/** A tinted 8x8 checker with grid lines, used by the UV diagnostic view. */
function checkerTexture(): THREE.DataTexture {
  if (uvChecker) return uvChecker;
  const size = 64;
  const cell = 8;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const offset = (y * size + x) * 4;
      const line = x % cell === 0 || y % cell === 0;
      const light = ((Math.floor(x / cell) + Math.floor(y / cell)) % 2) === 0;
      const base = line ? 42 : light ? 232 : 118;
      data[offset] = Math.min(255, base + Math.round((x / size) * 28));
      data[offset + 1] = Math.min(255, base + Math.round((y / size) * 22));
      data[offset + 2] = base;
      data[offset + 3] = 255;
    }
  }
  uvChecker = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  uvChecker.wrapS = THREE.RepeatWrapping;
  uvChecker.wrapT = THREE.RepeatWrapping;
  uvChecker.magFilter = THREE.NearestFilter;
  uvChecker.minFilter = THREE.LinearMipmapLinearFilter;
  uvChecker.generateMipmaps = true;
  uvChecker.colorSpace = THREE.SRGBColorSpace;
  uvChecker.needsUpdate = true;
  return uvChecker;
}

function Surface({
  spec,
  role,
  wire,
  doubleSide,
  vertexColors,
}: {
  spec: MaterialSpec;
  role: Role;
  wire: boolean;
  doubleSide?: boolean;
  vertexColors?: boolean;
}) {
  const viewMode = useMeshwick((state) => state.viewMode);
  if (viewMode === "clay") {
    return (
      <meshStandardMaterial
        color="#b9b1a4"
        roughness={0.86}
        metalness={0.02}
        wireframe={wire || spec.wireframe}
        side={doubleSide ? THREE.DoubleSide : THREE.FrontSide}
      />
    );
  }
  if (viewMode === "normals") return <meshNormalMaterial side={THREE.DoubleSide} />;
  if (viewMode === "uv") return <meshBasicMaterial map={checkerTexture()} side={THREE.DoubleSide} />;
  if (viewMode === "wireframe") {
    return <meshBasicMaterial color="#d98a55" wireframe transparent opacity={0.9} side={THREE.DoubleSide} />;
  }
  if (wire || spec.wireframe || spec.image || shaderMeta(spec.shader).mode === 0) {
    return <Pbr spec={spec} role={role} wire={wire} doubleSide={doubleSide} vertexColors={vertexColors} />;
  }
  return <GameShade spec={spec} role={role} />;
}

function primitiveLift(node: SceneNode): number {
  const p = node.params;
  switch (node.shape) {
    case "box":
      return (p.height ?? 1) / 2;
    case "sphere":
    case "icosa":
    case "dodeca":
      return p.radius ?? 0.5;
    case "ring":
      return 0;
    case "cylinder":
    case "cone":
      return (p.height ?? 1) / 2;
    case "capsule":
      return ((p.length ?? 0.7) + 2 * (p.radius ?? 0.22)) / 2;
    case "torus":
      return (p.radius ?? 0.4) + (p.tube ?? 0.12);
    default:
      return 0;
  }
}

function PrimitiveBody({ node, selected, wire }: { node: SceneNode; selected: boolean; wire: boolean }) {
  const p = node.params;
  const flat = node.shape === "plane" || node.shape === "ring";
  return (
    <mesh position={[0, primitiveLift(node), 0]} rotation={flat ? [-Math.PI / 2, 0, 0] : [0, 0, 0]} castShadow={!flat} receiveShadow>
      {node.shape === "box" && <boxGeometry args={[p.width ?? 1, p.height ?? 1, p.depth ?? 1]} />}
      {node.shape === "sphere" && <sphereGeometry args={[p.radius ?? 0.5, 24, 16]} />}
      {node.shape === "cylinder" && <cylinderGeometry args={[p.radiusTop ?? 0.4, p.radiusBottom ?? 0.4, p.height ?? 1, 20]} />}
      {node.shape === "cone" && <coneGeometry args={[p.radius ?? 0.45, p.height ?? 1, 20]} />}
      {node.shape === "torus" && <torusGeometry args={[p.radius ?? 0.4, p.tube ?? 0.12, 12, 24]} />}
      {node.shape === "plane" && <planeGeometry args={[p.width ?? 2, p.depth ?? 2]} />}
      {node.shape === "capsule" && <capsuleGeometry args={[p.radius ?? 0.22, p.length ?? 0.7, 6, 16]} />}
      {node.shape === "icosa" && <icosahedronGeometry args={[p.radius ?? 0.5, 0]} />}
      {node.shape === "dodeca" && <dodecahedronGeometry args={[p.radius ?? 0.5, 0]} />}
      {node.shape === "ring" && <ringGeometry args={[p.inner ?? 0.3, p.radius ?? 0.45, 40]} />}
      <Surface spec={node.material} role="body" wire={wire} doubleSide={flat} />
      {selected && <SelectionEdges />}
    </mesh>
  );
}

function LatheBody({ node, selected, wire }: { node: SceneNode; selected: boolean; wire: boolean }) {
  const geo = useMemo(() => {
    const points = node.profile?.points.map(([x, y]) => new THREE.Vector2(x, y)) ?? profile(node.shape);
    return new THREE.LatheGeometry(points, Math.round(node.profile?.segments ?? 20));
  }, [node.shape, node.profile]);
  useEffect(() => () => geo.dispose(), [geo]);
  return (
    <mesh geometry={geo} castShadow receiveShadow>
      <Surface spec={node.material} role="body" wire={wire} />
      {selected && <SelectionEdges />}
    </mesh>
  );
}

function LowpolyBody({ node, selected, wire }: { node: SceneNode; selected: boolean; wire: boolean }) {
  const geo = useMemo(() => {
    const source = node.shape === "custom" && node.mesh ? node.mesh : lowpolyMesh(node.shape);
    const flat = shadeMesh(source, node.shading ?? "flat", node.creaseAngle ?? 40);
    const buffer = new THREE.BufferGeometry();
    buffer.setAttribute("position", new THREE.BufferAttribute(flat.positions, 3));
    buffer.setAttribute("normal", new THREE.BufferAttribute(flat.normals, 3));
    buffer.setAttribute("uv", new THREE.BufferAttribute(flat.uvs, 2));
    if (flat.colors) buffer.setAttribute("color", new THREE.BufferAttribute(linearizeColors(flat.colors), 3));
    return buffer;
  }, [node.shape, node.mesh, node.shading, node.creaseAngle]);
  useEffect(() => () => geo.dispose(), [geo]);
  return (
    <mesh geometry={geo} castShadow receiveShadow>
      <Surface spec={node.material} role="body" wire={wire} vertexColors={Boolean(geo.getAttribute("color"))} />
      {selected && <SelectionEdges threshold={12} />}
    </mesh>
  );
}

function ExtrudeBody({ node, selected, wire }: { node: SceneNode; selected: boolean; wire: boolean }) {
  const geo = useMemo(() => buildExtrude(node.shape, node.profile), [node.shape, node.profile]);
  useEffect(() => () => geo.dispose(), [geo]);
  return (
    <mesh geometry={geo} castShadow receiveShadow>
      <Surface spec={node.material} role="body" wire={wire} />
      {selected && <SelectionEdges />}
    </mesh>
  );
}

function KitBody({ node, selected, wire }: { node: SceneNode; selected: boolean; wire: boolean }) {
  const parts = kitParts(node.shape);
  const flame = parts.find((part) => part.role === "flame");
  return (
    <>
      {flame && <pointLight position={flame.position} color="#ff7a2e" intensity={8} distance={5.5} decay={2} />}
      {parts.map((part, index) => (
        <mesh
          key={`${node.id}-${index}`}
          position={part.position}
          rotation={[part.rotation[0] * DEG, part.rotation[1] * DEG, part.rotation[2] * DEG]}
          scale={part.scale ?? [1, 1, 1]}
          castShadow
          receiveShadow
        >
          {part.geo === "box" && <boxGeometry args={part.args as [number, number, number]} />}
          {part.geo === "sphere" && <sphereGeometry args={part.args as [number, number, number]} />}
          {part.geo === "cylinder" && <cylinderGeometry args={part.args as [number, number, number, number]} />}
          {part.geo === "cone" && <coneGeometry args={part.args as [number, number, number]} />}
          {part.geo === "torus" && <torusGeometry args={part.args as [number, number, number, number, number]} />}
          {part.geo === "icosa" && <icosahedronGeometry args={part.args as [number, number]} />}
          {part.geo === "lathe" && <latheGeometry args={[profile(part.lathe || "bowl"), 18]} />}
          <Surface spec={node.material} role={part.role} wire={wire} />
          {selected && <SelectionEdges threshold={22} />}
        </mesh>
      ))}
    </>
  );
}

function Asset({
  node,
  selected,
  wire,
  hidden,
  lod,
  rig,
  weightPreview,
}: {
  node: SceneNode;
  selected: boolean;
  wire: boolean;
  hidden: boolean;
  lod?: SceneLodInfo;
  rig?: SceneRig;
  weightPreview?: WeightPreview | null;
}) {
  const select = useMeshwick((state) => state.select);
  const pivotPick = useMeshwick((state) => state.pivotPick);
  const selectedId = useMeshwick((state) => state.selectedId);
  const picking = pivotPick && selectedId === node.id;
  const painting = Boolean(weightPreview?.paint);
  const gl = useThree((state) => state.gl);
  const rotation: [number, number, number] = [
    node.rotation[0] * DEG,
    node.rotation[1] * DEG,
    node.rotation[2] * DEG,
  ];
  const offset: [number, number, number] = [-node.pivot[0], -node.pivot[1], -node.pivot[2]];
  return (
    <group
      name={node.id}
      userData={{
        meshwickId: node.id,
        ...(lod ? { meshwickLod: { id: lod.lod.id, name: lod.lod.name, level: lod.index, levelName: lod.level.name, distance: lod.level.distance } } : {}),
      }}
      position={node.position}
      visible={node.visible && !hidden}
      onClick={(event) => {
        event.stopPropagation();
        if (useMeshwick.getState().pivotPick) {
          if (node.id !== useMeshwick.getState().selectedId) return;
          const current = useMeshwick.getState().scene.nodes.find((item) => item.id === node.id);
          if (!current) return;
          // The click lands in world space; the pivot is stored in the node's
          // own geometry space, so invert the node matrix before saving it.
          const local = event.point.clone().applyMatrix4(nodeMatrix(current).invert());
          const round = (value: number) => Math.round(value * 1000) / 1000;
          const pivot: Vec3 = [round(local.x), round(local.y), round(local.z)];
          useMeshwick.getState().patchNode(node.id, () => withPivot(current, pivot), true);
          useMeshwick.getState().setPivotPick(false);
          return;
        }
        const native = event.nativeEvent as PointerEvent;
        select(node.id, native.shiftKey || native.metaKey || native.ctrlKey);
      }}
      onPointerOver={(event) => {
        event.stopPropagation();
        gl.domElement.style.cursor = painting ? "crosshair" : picking ? "crosshair" : "pointer";
      }}
      onPointerOut={() => {
        gl.domElement.style.cursor = painting ? "crosshair" : "grab";
      }}
    >
      <group position={node.pivot} rotation={rotation} scale={node.scale}>
        <group position={offset}>
          {rig && canRigNode(node) ? (
            <RiggedBody
              node={node}
              rig={rig}
              selected={selected}
              material={
                <Surface
                  spec={node.material}
                  role="body"
                  wire={wire}
                  vertexColors={node.kind === "lowpoly" && Boolean(node.mesh?.colors?.length)}
                />
              }
              weightPreview={weightPreview}
            />
          ) : (
            <>
              {node.kind === "primitive" && <PrimitiveBody node={node} selected={selected} wire={wire} />}
              {node.kind === "kit" && <KitBody node={node} selected={selected} wire={wire} />}
              {node.kind === "lathe" && <LatheBody node={node} selected={selected} wire={wire} />}
              {node.kind === "extrude" && <ExtrudeBody node={node} selected={selected} wire={wire} />}
              {node.kind === "lowpoly" && <LowpolyBody node={node} selected={selected} wire={wire} />}
              {node.kind === "model" && <ModelBody node={node} selected={selected} />}
            </>
          )}
        </group>
      </group>
    </group>
  );
}

function SelectionPivot({ nodes, tool, snap }: { nodes: SceneNode[]; tool: Gizmo; snap: boolean }) {
  const [pivot, setPivot] = useState<THREE.Group | null>(null);
  const start = useRef<{ pivot: THREE.Matrix4; nodes: { id: string; matrix: THREE.Matrix4; pivot: Vec3 }[] } | null>(null);
  const dragging = useRef(false);
  const recorded = useRef(false);
  const patchNodes = useMeshwick((state) => state.patchNodes);

  const center = useMemo(() => {
    if (nodes.length === 1) {
      const point = worldPivot(nodes[0]);
      return new THREE.Vector3(point[0], point[1], point[2]);
    }
    const sum = new THREE.Vector3();
    for (const node of nodes) {
      const box = nodeWorldBox(node);
      sum.add(
        new THREE.Vector3(
          (box.min[0] + box.max[0]) / 2,
          (box.min[1] + box.max[1]) / 2,
          (box.min[2] + box.max[2]) / 2,
        ),
      );
    }
    return nodes.length ? sum.multiplyScalar(1 / nodes.length) : sum;
  }, [nodes]);

  useLayoutEffect(() => {
    if (!pivot || dragging.current) return;
    pivot.position.copy(center);
    pivot.quaternion.identity();
    pivot.scale.set(1, 1, 1);
    pivot.updateMatrixWorld(true);
  }, [pivot, center]);

  const begin = () => {
    if (!pivot) return;
    dragging.current = true;
    recorded.current = false;
    pivot.updateMatrixWorld(true);
    start.current = {
      pivot: pivot.matrix.clone(),
      nodes: nodes.map((node) => ({ id: node.id, matrix: nodeMatrix(node), pivot: node.pivot })),
    };
  };

  const apply = () => {
    const snapshot = start.current;
    if (!pivot || !snapshot) return;
    pivot.updateMatrixWorld(true);
    if (pivot.matrix.equals(snapshot.pivot)) return;
    if (!recorded.current) {
      useMeshwick.getState().pushPast(useMeshwick.getState().scene);
      recorded.current = true;
    }
    const delta = pivot.matrix.clone().multiply(snapshot.pivot.clone().invert());
    const updates = snapshot.nodes.map(({ id, matrix, pivot: nodePivot }) => ({
      id,
      ...transformFromMatrix(delta.clone().multiply(matrix), nodePivot),
    }));
    patchNodes(updates, false);
  };

  const end = () => {
    apply();
    start.current = null;
    dragging.current = false;
    recorded.current = false;
  };

  return (
    <>
      <group ref={setPivot} />
      {pivot && nodes.length > 0 && (
        <>
          {nodes.length === 1 && (
            <mesh position={center} raycast={() => {}} renderOrder={999}>
              <sphereGeometry args={[0.035, 12, 8]} />
              <meshBasicMaterial color={COPPER} depthTest={false} transparent opacity={0.9} />
            </mesh>
          )}
          <TransformControls
            object={pivot}
            mode={tool}
            size={0.85}
            translationSnap={snap ? 0.25 : null}
            rotationSnap={snap ? Math.PI / 12 : null}
            scaleSnap={snap ? 0.1 : null}
            onMouseDown={begin}
            onObjectChange={apply}
            onMouseUp={end}
          />
        </>
      )}
    </>
  );
}

function Stage() {
  const environment = useMeshwick((state) => state.scene.environment);
  const lights = useMeshwick((state) => state.scene.lights);
  const look = ENV_LOOK[environment];
  const { gl, scene } = useThree();
  useEffect(() => {
    gl.setClearColor(look.bg);
    scene.fog = new THREE.Fog(look.fog, 14, 40);
  }, [gl, scene, look]);
  return (
    <>
      <hemisphereLight args={[look.hemiSky, look.hemiGround, 0.55]} />
      <ambientLight intensity={look.ambient} />
      <directionalLight
        position={[7, 11, 5]}
        intensity={look.key}
        color={look.keyColor}
        castShadow
        shadow-mapSize-width={1024}
        shadow-mapSize-height={1024}
        shadow-camera-far={36}
        shadow-camera-left={-12}
        shadow-camera-right={12}
        shadow-camera-top={12}
        shadow-camera-bottom={-12}
        shadow-bias={-0.00035}
      />
      <directionalLight position={[-6, 4, -4]} intensity={0.35} color={look.fill} />
      {lights.map((light) => (
        <pointLight key={light.id} position={light.position} color={light.color} intensity={light.intensity} distance={light.distance} decay={2} />
      ))}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.012, 0]} receiveShadow>
        <circleGeometry args={[28, 64]} />
        <meshStandardMaterial color={look.ground} roughness={1} metalness={0} />
      </mesh>
      <Grid
        args={[24, 24]}
        position={[0, 0.001, 0]}
        cellSize={0.5}
        cellThickness={0.6}
        cellColor={look.cell}
        sectionSize={2}
        sectionThickness={1.1}
        sectionColor={look.section}
        fadeDistance={22}
        fadeStrength={1.4}
        infiniteGrid
      />
    </>
  );
}

function poseFrom(camera: THREE.Camera, target: THREE.Vector3): CameraDoc {
  const dx = camera.position.x - target.x;
  const dy = camera.position.y - target.y;
  const dz = camera.position.z - target.z;
  const distance = Math.min(28, Math.max(1.2, Math.hypot(dx, dy, dz) || 1.2));
  const pitch = (Math.asin(Math.min(1, Math.max(-1, dy / distance))) * 180) / Math.PI;
  const yaw = (Math.atan2(dx, dz) * 180) / Math.PI;
  const num = (n: number) => Math.round(n * 100) / 100;
  return {
    target: [num(target.x), num(target.y), num(target.z)],
    distance: num(distance),
    yaw: num(yaw),
    pitch: Math.min(88, Math.max(4, num(pitch))),
  };
}

function applyPose(camera: THREE.Camera, rig: { target: THREE.Vector3; update?: () => void }, cam: CameraDoc) {
  const pitch = cam.pitch * DEG;
  const yaw = cam.yaw * DEG;
  const planar = Math.cos(pitch);
  applyingCam = true;
  camera.position.set(
    cam.target[0] + cam.distance * planar * Math.sin(yaw),
    cam.target[1] + cam.distance * Math.sin(pitch),
    cam.target[2] + cam.distance * planar * Math.cos(yaw),
  );
  rig.target.set(cam.target[0], cam.target[1], cam.target[2]);
  rig.update?.();
  applyingCam = false;
}

function CameraRig() {
  const cam = useMeshwick((state) => state.scene.camera);
  const { camera, controls } = useThree();
  useLayoutEffect(() => {
    const rig = controls as { target?: THREE.Vector3; update?: () => void } | null;
    if (!rig?.target) return;
    applyPose(camera, rig as { target: THREE.Vector3; update?: () => void }, cam);
  }, [cam, camera, controls]);
  return null;
}

function LookSync() {
  const { camera, controls, gl } = useThree();
  const scene = useMeshwick((state) => state.scene);
  useEffect(() => {
    const rig = controls as { addEventListener?: (type: string, cb: () => void) => void; removeEventListener?: (type: string, cb: () => void) => void; target?: THREE.Vector3 } | null;
    if (!rig?.addEventListener || !rig.target) return;
    const onEnd = () => {
      if (applyingCam || !rig.target) return;
      const next = poseFrom(camera, rig.target);
      if (!sameCamera(useMeshwick.getState().scene.camera, next)) useMeshwick.getState().setCamera(next);
    };
    rig.addEventListener("end", onEnd);
    return () => rig.removeEventListener?.("end", onEnd);
  }, [camera, controls]);
  useEffect(() => {
    registerViewport(gl.domElement);
    return () => registerViewport(null);
  }, [gl]);
  useEffect(() => {
    const handle = window.setTimeout(() => publishFrame(gl.domElement), 360);
    return () => window.clearTimeout(handle);
  }, [scene, gl]);
  return null;
}

function Playback() {
  useFrame((_, delta) => {
    const state = useMeshwick.getState();
    if (state.playing) state.advancePlayhead(delta);
  });
  return null;
}

function World() {
  const nodes = useMeshwick((state) => state.scene.nodes);
  const animation = useMeshwick((state) => state.scene.animation);
  const lods = useMeshwick((state) => state.scene.lods);
  const rigs = useMeshwick((state) => state.scene.rigs);
  const weightPreview = useMeshwick((state) => state.weightPreview);
  const playhead = useMeshwick((state) => state.playhead);
  const displayNodes = useMemo(
    () => nodes.map((node) => sampleNode(node, animation, playhead)),
    [nodes, animation, playhead],
  );
  const [activeLods, setActiveLods] = useState<Record<string, string>>({});
  const activeLodsRef = useRef<Record<string, string>>({});
  const lodInfo = useMemo(() => {
    const map = new Map<string, SceneLodInfo>();
    for (const lod of lods) {
      lod.levels.forEach((level, index) => map.set(level.nodeId, { lod, level, index }));
    }
    return map;
  }, [lods]);
  const lodAnchors = useMemo(() => {
    return lods.flatMap((lod: SceneLod) => {
      const first = nodes.find((node) => node.id === lod.levels[0]?.nodeId);
      if (!first) return [];
      const box = nodeWorldBox(first);
      return [{
        lod,
        center: new THREE.Vector3(
          (box.min[0] + box.max[0]) / 2,
          (box.min[1] + box.max[1]) / 2,
          (box.min[2] + box.max[2]) / 2,
        ),
      }];
    });
  }, [lods, nodes]);
  useFrame(({ camera }) => {
    const next: Record<string, string> = {};
    for (const anchor of lodAnchors) {
      const level = lodLevelForDistance(anchor.lod.levels, camera.position.distanceTo(anchor.center));
      if (level) next[anchor.lod.id] = level.nodeId;
    }
    const prev = activeLodsRef.current;
    const keys = Object.keys(next);
    const changed = keys.length !== Object.keys(prev).length || keys.some((key) => prev[key] !== next[key]);
    if (!changed) return;
    activeLodsRef.current = next;
    setActiveLods(next);
  });
  const selectedIds = useMeshwick((state) => state.selectedIds);
  const selectedLod = selectedIds.length === 1 ? lodInfo.get(selectedIds[0])?.lod : undefined;
  const hiddenIds = useMemo(() => {
    const kept = new Set<string>();
    for (const lod of lods) {
      const forced = selectedLod?.id === lod.id ? selectedIds[0] : undefined;
      const active = forced ?? activeLods[lod.id] ?? lod.levels[0]?.nodeId;
      if (active) kept.add(active);
    }
    const hidden = new Set<string>();
    for (const lod of lods) {
      for (const level of lod.levels) if (!kept.has(level.nodeId)) hidden.add(level.nodeId);
    }
    return hidden;
  }, [lods, activeLods, selectedIds, selectedLod]);
  const tool = useMeshwick((state) => state.tool);
  const snap = useMeshwick((state) => state.snap);
  const wire = useMeshwick((state) => state.wire);
  const axes = useMeshwick((state) => state.axes);
  const pivotPick = useMeshwick((state) => state.pivotPick);
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const selectedNodes = useMemo(() => nodes.filter((node) => selectedSet.has(node.id)), [nodes, selectedSet]);
  const group = useRef<THREE.Group>(null);
  useFrame((state) => {
    gameTime.value = state.clock.elapsedTime;
  });
  useEffect(() => {
    setExportRoot(group.current);
    return () => setExportRoot(null);
  }, []);
  return (
    <>
      <Stage />
      <OrbitControls makeDefault enableDamping dampingFactor={0.12} maxPolarAngle={Math.PI / 2 - 0.02} minPolarAngle={0.08} minDistance={1.2} maxDistance={28} target={[0, 0.6, 0]} />
      <CameraRig />
      <LookSync />
      <Playback />
      <group ref={group}>
        {displayNodes.map((node) => {
          const rig = findRigForNode(rigs, node.id);
          const nodeWeightPreview =
            selectedSet.has(node.id) && rig && weightPreview?.rigId === rig.id
              ? weightPreview
              : null;
          return (
            <Asset
              key={node.id}
              node={node}
              selected={selectedSet.has(node.id)}
              wire={wire}
              hidden={hiddenIds.has(node.id)}
              lod={lodInfo.get(node.id)}
              rig={rig}
              weightPreview={nodeWeightPreview}
            />
          );
        })}
      </group>
      {!pivotPick && <SelectionPivot nodes={selectedNodes} tool={tool} snap={snap} />}
      {axes && <axesHelper args={[1.15]} />}
    </>
  );
}

/**
 * A lost GPU context is recoverable, but only if the page asks for it: cancelling
 * the event keeps the context restorable, and a fresh renderer rebuilds the
 * resources three.js holds. Without this a driver reset leaves a black rectangle
 * over unsaved work.
 */
export function Viewport() {
  const [canvas, setCanvas] = useState<HTMLCanvasElement | null>(null);
  const [generation, setGeneration] = useState(0);
  const [lost, setLost] = useState(false);

  useEffect(() => {
    if (!canvas) return;
    const onLost = (event: Event) => {
      event.preventDefault();
      setLost(true);
    };
    const onRestored = () => {
      setLost(false);
      setGeneration((value) => value + 1);
    };
    canvas.addEventListener("webglcontextlost", onLost);
    canvas.addEventListener("webglcontextrestored", onRestored);
    return () => {
      canvas.removeEventListener("webglcontextlost", onLost);
      canvas.removeEventListener("webglcontextrestored", onRestored);
    };
  }, [canvas]);

  return (
    <>
      <Canvas
        key={generation}
        shadows
        dpr={[1, 1.75]}
        camera={{ position: [5.2, 3.4, 6.3], fov: 38, near: 0.08, far: 80 }}
        gl={{ antialias: true, preserveDrawingBuffer: true }}
        onPointerMissed={() => useMeshwick.getState().select(null)}
        onCreated={({ gl }) => {
          gl.toneMapping = THREE.ACESFilmicToneMapping;
          gl.toneMappingExposure = 1.05;
          setCanvas(gl.domElement);
        }}
      >
        <World />
      </Canvas>
      {lost && (
        <div
          className="stage-wait"
          style={{ position: "absolute", inset: 0, zIndex: 4, background: "rgba(16,14,12,0.82)" }}
        >
          The GPU context was lost. Restoring the viewport…
        </div>
      )}
    </>
  );
}
