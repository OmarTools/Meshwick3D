import * as THREE from "three";
import { clone as cloneSkeleton } from "three/examples/jsm/utils/SkeletonUtils.js";
import { nodeWorldBox } from "@/lib/meshwick/bounds";
import { roleStyle } from "@/lib/meshwick/materials";
import { ENV_LOOK } from "@/lib/meshwick/look";
import { estimateTris, MAX_IMAGE_SOURCE, type SceneDoc } from "@/lib/meshwick/types";
import { getViewportRoot } from "./export-scene";
import { createGameMaterial, retint } from "./game-shader";

export type BakeResult = {
  image: string;
  imageName: string;
  width: number;
  height: number;
  meshes: number;
  triangles: number;
};

const BAKE_SIZE = 512;
const DEG = Math.PI / 180;

/**
 * Render every triangle in UV space while keeping the normal view position for
 * lighting and depth. This turns a PBR material and its procedural map into a
 * tileable albedo image.
 */
function projectedMaterial(material: THREE.Material): THREE.Material {
  const next = material.clone();
  next.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace(
      "#include <project_vertex>",
      `#include <project_vertex>
  gl_Position = vec4(uv * 2.0 - 1.0, gl_Position.z / max(gl_Position.w, 0.00001), 1.0);`,
    );
  };
  next.customProgramCacheKey = () => `meshwick-bake-${material.uuid}`;
  next.depthTest = true;
  next.depthWrite = !next.transparent;
  next.side = THREE.DoubleSide;
  if ("wireframe" in next) (next as THREE.MeshBasicMaterial).wireframe = false;
  next.needsUpdate = true;
  return next;
}

function bakeCamera(scene: SceneDoc): THREE.PerspectiveCamera {
  const cam = scene.camera;
  const pitch = cam.pitch * DEG;
  const yaw = cam.yaw * DEG;
  const planar = Math.cos(pitch);
  const target = new THREE.Vector3(cam.target[0], cam.target[1], cam.target[2]);
  const camera = new THREE.PerspectiveCamera(38, 1, 0.05, 120);
  camera.position.set(
    target.x + cam.distance * planar * Math.sin(yaw),
    target.y + cam.distance * Math.sin(pitch),
    target.z + cam.distance * planar * Math.cos(yaw),
  );
  camera.lookAt(target);
  camera.updateMatrixWorld(true);
  return camera;
}

function bakeLights(scene: SceneDoc): THREE.Light[] {
  const look = ENV_LOOK[scene.environment];
  const hemi = new THREE.HemisphereLight(look.hemiSky, look.hemiGround, 0.55);
  const ambient = new THREE.AmbientLight(0xffffff, look.ambient);
  const key = new THREE.DirectionalLight(look.keyColor, look.key);
  key.position.set(7, 11, 5);
  const fill = new THREE.DirectionalLight(look.fill, 0.35);
  fill.position.set(-6, 4, -4);
  const points = scene.lights.map((light) => {
    const point = new THREE.PointLight(light.color, light.intensity, light.distance, 2);
    point.position.set(light.position[0], light.position[1], light.position[2]);
    return point;
  });
  return [hemi, ambient, key, fill, ...points];
}

/**
 * Bakes the selected node's surface materials into a 512px PNG albedo.
 * PBR materials are rasterized in their real UV layout. Game shaders are
 * evaluated on a flat bake plane, which preserves their procedural pattern
 * without needing the mesh's screen-space fragment derivatives.
 */
export function bakeNodeTexture(scene: SceneDoc, nodeId: string): BakeResult {
  const node = scene.nodes.find((item) => item.id === nodeId);
  if (!node) throw new Error("Select a mesh before baking.");
  if (node.kind === "model") {
    throw new Error("Imported models keep their source materials; bake a Meshwick mesh or import an image map.");
  }
  const root = getViewportRoot();
  if (!root) throw new Error("Open the 3D viewport before baking.");
  const source = root.children.find((child) => child.userData.meshwickId === nodeId) as THREE.Group | undefined;
  if (!source) throw new Error("This mesh is not ready to bake yet.");

  const createdMaterials: THREE.Material[] = [];
  const createdGeometries: THREE.BufferGeometry[] = [];
  const bakeScene = new THREE.Scene();
  let meshCount = 0;
  let sourceMeshes = 0;
  source.traverse((object) => {
    if ((object as THREE.Mesh).isMesh && !object.userData.meshwickHelper) sourceMeshes += 1;
  });
  const triangles = estimateTris(node);
  let camera: THREE.Camera;

  const shaderBake = !node.material.image && node.material.shader !== "lit";
  if (shaderBake) {
    const style = roleStyle("body", node.material);
    const material = createGameMaterial(node.material.shader);
    retint(material, node.material.shader, style.color, node.material.accent || style.color, node.material.opacity);
    material.uniforms.uTime = { value: 0 };
    material.depthTest = false;
    material.depthWrite = false;
    material.side = THREE.DoubleSide;
    createdMaterials.push(material);

    const box = nodeWorldBox(node);
    const center = new THREE.Vector3(
      (box.min[0] + box.max[0]) / 2,
      (box.min[1] + box.max[1]) / 2,
      (box.min[2] + box.max[2]) / 2,
    );
    const geometry = new THREE.PlaneGeometry(2.2, 2.2);
    createdGeometries.push(geometry);
    const plane = new THREE.Mesh(geometry, material);
    plane.position.copy(center);
    bakeScene.add(plane);
    meshCount = sourceMeshes;

    const ortho = new THREE.OrthographicCamera(-1.05, 1.05, 1.05, -1.05, 0.01, 100);
    ortho.position.set(center.x, center.y, center.z + 4);
    ortho.lookAt(center);
    ortho.updateMatrixWorld(true);
    camera = ortho;
  } else {
    const clone = cloneSkeleton(source) as THREE.Group;
    clone.visible = true;
    const removed: THREE.Object3D[] = [];
    clone.traverse((object) => {
      if (object.userData.meshwickHelper || (object as THREE.Light).isLight) removed.push(object);
    });
    for (const object of removed) object.parent?.remove(object);
    clone.traverse((object) => {
      object.visible = true;
    });
    clone.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (!mesh.isMesh || !mesh.geometry) return;
      if (!mesh.geometry.getAttribute("uv")) return;
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      const projected = materials.map((material) => {
        const next = projectedMaterial(material);
        createdMaterials.push(next);
        return next;
      });
      mesh.material = Array.isArray(mesh.material) ? projected : projected[0];
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      mesh.frustumCulled = false;
      meshCount += 1;
    });
    if (!meshCount) {
      for (const material of createdMaterials) material.dispose();
      throw new Error("This mesh has no UV coordinates to bake into a texture.");
    }
    bakeScene.add(clone);
    camera = bakeCamera(scene);
  }

  for (const light of bakeLights(scene)) bakeScene.add(light);

  let renderer: THREE.WebGLRenderer | null = null;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    renderer.setPixelRatio(1);
    renderer.setSize(BAKE_SIZE, BAKE_SIZE, false);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.setClearColor(0x000000, 0);
    renderer.render(bakeScene, camera);
    const image = renderer.domElement.toDataURL("image/png");
    if (image.length > MAX_IMAGE_SOURCE) {
      throw new Error("The baked image is too large. Try a simpler material.");
    }
    return {
      image,
      imageName: `${node.name} bake.png`.slice(0, 80),
      width: BAKE_SIZE,
      height: BAKE_SIZE,
      meshes: meshCount,
      triangles,
    };
  } finally {
    for (const material of createdMaterials) material.dispose();
    for (const geometry of createdGeometries) geometry.dispose();
    renderer?.dispose();
    renderer?.forceContextLoss();
  }
}
