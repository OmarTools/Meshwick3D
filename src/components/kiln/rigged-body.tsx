import { useEffect, useLayoutEffect, useMemo, useRef, type ReactNode } from "react";
import * as THREE from "three";
import { facetMesh, lowpolyMesh } from "@/lib/kiln/lowpoly";
import { latheProfile } from "@/lib/kiln/profiles";
import {
  boneWeightAt,
  rigBindHeads,
  rigBoneObjectName,
  sampleRigPose,
  weightHeatColor,
} from "@/lib/kiln/rigging";
import { useKiln } from "@/lib/kiln/store";
import type { RigBone, SceneNode, SceneRig } from "@/lib/kiln/types";
import { buildExtrude } from "./geometries";

const DEG = Math.PI / 180;

function vertexGeometry(
  kind: SceneNode["kind"],
  shape: string,
  params: SceneNode["params"],
  mesh: SceneNode["mesh"],
): THREE.BufferGeometry | null {
  if (kind === "model" || kind === "kit" || (kind === "primitive" && shape === "plane")) return null;
  if (kind === "primitive") {
    const p = params;
    let geometry: THREE.BufferGeometry;
    let lift = 0;
    switch (shape) {
      case "box": {
        const height = p.height ?? 1;
        geometry = new THREE.BoxGeometry(p.width ?? 1, height, p.depth ?? 1);
        lift = height / 2;
        break;
      }
      case "sphere": {
        const radius = p.radius ?? 0.5;
        geometry = new THREE.SphereGeometry(radius, 24, 16);
        lift = radius;
        break;
      }
      case "cylinder": {
        const height = p.height ?? 1;
        geometry = new THREE.CylinderGeometry(p.radiusTop ?? 0.4, p.radiusBottom ?? 0.4, height, 20);
        lift = height / 2;
        break;
      }
      case "cone": {
        const height = p.height ?? 1;
        geometry = new THREE.ConeGeometry(p.radius ?? 0.45, height, 20);
        lift = height / 2;
        break;
      }
      case "torus": {
        const radius = p.radius ?? 0.42;
        const tube = p.tube ?? 0.12;
        geometry = new THREE.TorusGeometry(radius, tube, 12, 24);
        lift = radius + tube;
        break;
      }
      case "capsule": {
        const radius = p.radius ?? 0.22;
        const length = p.length ?? 0.7;
        geometry = new THREE.CapsuleGeometry(radius, length, 6, 16);
        lift = (length + 2 * radius) / 2;
        break;
      }
      case "icosa": {
        const radius = p.radius ?? 0.5;
        geometry = new THREE.IcosahedronGeometry(radius, 0);
        lift = radius;
        break;
      }
      default:
        return null;
    }
    geometry.translate(0, lift, 0);
    return geometry;
  }
  if (kind === "lathe") {
    return new THREE.LatheGeometry(latheProfile(shape).map(([x, y]) => new THREE.Vector2(x, y)), 20);
  }
  if (kind === "extrude") return buildExtrude(shape);
  if (kind === "lowpoly") {
    const source = mesh ?? lowpolyMesh(shape);
    const flat = facetMesh(source);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(flat.positions, 3));
    geometry.setAttribute("normal", new THREE.BufferAttribute(flat.normals, 3));
    geometry.setAttribute("uv", new THREE.BufferAttribute(flat.uvs, 2));
    return geometry;
  }
  return null;
}

function distanceToBone(x: number, y: number, z: number, head: readonly number[], length: number): number {
  const t = length <= 0 ? 0 : Math.max(0, Math.min(1, (y - head[1]) / length));
  const dx = x - head[0];
  const dy = y - (head[1] + length * t);
  const dz = z - head[2];
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

/** Bind every vertex to its two closest bones with inverse-distance weights. */
function attachSkin(geometry: THREE.BufferGeometry, bones: RigBone[]): THREE.BufferGeometry {
  const positions = geometry.getAttribute("position");
  if (!positions) return geometry;
  const heads = rigBindHeads({ bones });
  const segments = bones.map((bone) => ({
    head: heads.get(bone.id) ?? bone.offset,
    length: bone.length,
  }));
  const skinIndex = new Uint16Array(positions.count * 4);
  const skinWeight = new Float32Array(positions.count * 4);
  for (let vertex = 0; vertex < positions.count; vertex += 1) {
    const x = positions.getX(vertex);
    const y = positions.getY(vertex);
    const z = positions.getZ(vertex);
    const nearest = segments
      .map((segment, index) => ({
        index,
        distance: distanceToBone(x, y, z, segment.head, segment.length),
      }))
      .sort((a, b) => a.distance - b.distance)
      .slice(0, 2);
    const scores = nearest.map((item) => 1 / Math.pow(item.distance + 0.035, 2));
    const total = scores.reduce((sum, value) => sum + value, 0) || 1;
    nearest.forEach((item, slot) => {
      skinIndex[vertex * 4 + slot] = item.index;
      skinWeight[vertex * 4 + slot] = scores[slot] / total;
    });
  }
  geometry.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(skinIndex, 4));
  geometry.setAttribute("skinWeight", new THREE.Float32BufferAttribute(skinWeight, 4));
  return geometry;
}

function buildBones(rigId: string, bones: RigBone[]) {
  const objects = bones.map((spec) => {
    const bone = new THREE.Bone();
    bone.name = rigBoneObjectName({ id: rigId }, spec);
    bone.position.set(spec.offset[0], spec.offset[1], spec.offset[2]);
    return { spec, bone };
  });
  const byId = new Map(objects.map((item) => [item.spec.id, item.bone]));
  for (const item of objects) {
    const parent = item.spec.parentId ? byId.get(item.spec.parentId) : undefined;
    if (parent) parent.add(item.bone);
  }
  const roots = objects.filter((item) => !item.spec.parentId || !byId.has(item.spec.parentId)).map((item) => item.bone);
  return {
    bones: objects.map((item) => item.bone),
    roots,
    skeleton: new THREE.Skeleton(objects.map((item) => item.bone)),
  };
}

export function RiggedBody({
  node,
  rig,
  selected,
  material,
  weightBoneId,
}: {
  node: SceneNode;
  rig: SceneRig;
  selected: boolean;
  material: ReactNode;
  weightBoneId?: string | null;
}) {
  const playhead = useKiln((state) => state.playhead);
  const meshRef = useRef<THREE.SkinnedMesh>(null);
  const heatmapRef = useRef<THREE.SkinnedMesh>(null);
  const armatureRef = useRef<THREE.Group>(null);
  const geometry = useMemo(() => {
    const next = vertexGeometry(node.kind, node.shape, node.params, node.mesh);
    return next ? attachSkin(next, rig.bones) : null;
  }, [node.kind, node.shape, node.params, node.mesh, rig.bones]);
  const rigObjects = useMemo(() => buildBones(rig.id, rig.bones), [rig.id, rig.bones]);
  const pose = useMemo(() => sampleRigPose(rig, playhead), [rig, playhead]);
  const weightBoneIndex = weightBoneId
    ? rig.bones.findIndex((bone) => bone.id === weightBoneId)
    : -1;
  const heatmapGeometry = useMemo(() => {
    if (!geometry || weightBoneIndex < 0) return null;
    const skinIndex = geometry.getAttribute("skinIndex");
    const skinWeight = geometry.getAttribute("skinWeight");
    if (!skinIndex || !skinWeight) return null;
    const indexArray = (skinIndex as THREE.BufferAttribute).array as ArrayLike<number>;
    const weightArray = (skinWeight as THREE.BufferAttribute).array as ArrayLike<number>;
    const colors = new Float32Array(skinIndex.count * 3);
    for (let vertex = 0; vertex < skinIndex.count; vertex += 1) {
      const [red, green, blue] = weightHeatColor(
        boneWeightAt(indexArray, weightArray, vertex, weightBoneIndex),
      );
      colors[vertex * 3] = red;
      colors[vertex * 3 + 1] = green;
      colors[vertex * 3 + 2] = blue;
    }
    const next = geometry.clone();
    next.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
    return next;
  }, [geometry, weightBoneIndex]);

  useEffect(() => () => geometry?.dispose(), [geometry]);
  useEffect(() => () => heatmapGeometry?.dispose(), [heatmapGeometry]);

  useLayoutEffect(() => {
    const mesh = meshRef.current;
    const armature = armatureRef.current;
    if (!mesh || !armature) return;
    for (const bone of rigObjects.bones) bone.rotation.set(0, 0, 0);
    armature.updateMatrixWorld(true);
    mesh.bind(rigObjects.skeleton);
    mesh.normalizeSkinWeights();
  }, [geometry, rigObjects, meshRef, armatureRef]);

  useLayoutEffect(() => {
    for (const [index, bone] of rigObjects.bones.entries()) {
      const rotation = pose[rig.bones[index]?.id] ?? [0, 0, 0];
      bone.rotation.set(rotation[0] * DEG, rotation[1] * DEG, rotation[2] * DEG, "XYZ");
    }
    armatureRef.current?.updateMatrixWorld(true);
    rigObjects.skeleton.update();
  }, [pose, rig.bones, rigObjects]);

  useLayoutEffect(() => {
    const mesh = heatmapRef.current;
    if (!mesh) return;
    mesh.bind(rigObjects.skeleton);
  }, [heatmapGeometry, rigObjects]);

  useLayoutEffect(() => {
    const armature = armatureRef.current;
    if (!armature || !selected) return;
    const helper = new THREE.SkeletonHelper(armature);
    helper.userData.kilnHelper = true;
    helper.renderOrder = 999;
    helper.material = new THREE.LineBasicMaterial({
      color: 0xc56a3a,
      depthTest: false,
      transparent: true,
      opacity: 0.92,
    });
    armature.add(helper);
    return () => {
      armature.remove(helper);
      helper.geometry.dispose();
      if (Array.isArray(helper.material)) {
        for (const item of helper.material) item.dispose();
      } else {
        helper.material.dispose();
      }
    };
  }, [selected, rigObjects]);

  if (!geometry) return null;
  return (
    <>
      <skinnedMesh
        ref={meshRef}
        geometry={geometry}
        skeleton={rigObjects.skeleton}
        castShadow
        receiveShadow
        frustumCulled={false}
      >
        {material}
      </skinnedMesh>
      {heatmapGeometry && (
        <skinnedMesh
          ref={heatmapRef}
          geometry={heatmapGeometry}
          skeleton={rigObjects.skeleton}
          userData={{ kilnHelper: true }}
          renderOrder={2}
          frustumCulled={false}
        >
          <meshBasicMaterial
            vertexColors
            toneMapped={false}
            side={THREE.DoubleSide}
            depthWrite={false}
            polygonOffset
            polygonOffsetFactor={-2}
            polygonOffsetUnits={-2}
          />
        </skinnedMesh>
      )}
      <group ref={armatureRef} name={`${rig.id} armature`}>
        {rigObjects.roots.map((bone) => (
          <primitive key={bone.uuid} object={bone} />
        ))}
      </group>
    </>
  );
}
