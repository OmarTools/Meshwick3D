import * as THREE from "three";
import { drawTexture } from "@/lib/meshwick/draw-texture";
import type { TextureKind } from "@/lib/meshwick/types";

const cache = new Map<string, THREE.CanvasTexture>();

export function textureFor(kind: TextureKind, scale: number): THREE.CanvasTexture {
  const key = `${kind}@${scale}`;
  const cached = cache.get(key);
  if (cached) return cached;
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext("2d");
  if (ctx) drawTexture(kind, ctx, 256, 256);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(scale, scale);
  texture.anisotropy = 8;
  cache.set(key, texture);
  return texture;
}
