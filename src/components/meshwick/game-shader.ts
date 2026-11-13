import * as THREE from "three";
import { shaderMeta, type ShaderId } from "@/lib/meshwick/shaders";

export const gameTime = { value: 0 };

const vertex = `
varying vec3 vN;
varying vec3 vP;
varying vec3 vV;
varying vec2 vUv;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vP = world.xyz;
  vN = normalize(mat3(modelMatrix) * normal);
  vV = normalize(cameraPosition - world.xyz);
  vUv = uv;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const fragment = `
precision highp float;
uniform float uTime;
uniform float uMode;
uniform vec3 uColor;
uniform vec3 uAccent;
uniform float uOpacity;
varying vec3 vN;
varying vec3 vP;
varying vec3 vV;
varying vec2 vUv;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float hash(vec3 p) { return hash(p.xy + vec2(p.z * 17.13, p.z * 3.71)); }
float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  float a = hash(i);
  float b = hash(i + vec2(1.0, 0.0));
  float c = hash(i + vec2(0.0, 1.0));
  float d = hash(i + vec2(1.0, 1.0));
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
float noise(vec3 p) { return noise(p.xy + vec2(p.z, p.z * 0.37)); }
float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += a * noise(p);
    p = p * 2.07 + vec2(1.7, 9.2);
    a *= 0.5;
  }
  return v;
}

void main() {
  vec3 N = normalize(vN);
  vec3 V = normalize(vV);
  vec3 L = normalize(vec3(0.42, 0.86, 0.32));
  float ndl = clamp(dot(N, L), 0.0, 1.0);
  float fres = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 2.2);
  float t = uTime;
  vec3 p = vP;
  vec3 col = uColor;
  vec3 acc = uAccent;
  vec3 rgb = col;
  float alpha = uOpacity;
  float m = uMode;
  vec2 uv = vUv;

  if (m < 1.5) {
    float band = ndl > 0.7 ? 1.0 : ndl > 0.36 ? 0.66 : ndl > 0.12 ? 0.36 : 0.14;
    rgb = col * band + acc * fres * 0.55;
  } else if (m < 2.5) {
    rgb = col * (0.12 + ndl * 0.55) + acc * pow(fres, 1.15) * 1.6;
  } else if (m < 3.5) {
    float veins = smoothstep(0.45, 0.7, fbm(p.xz * 1.7 + p.y * 0.4));
    rgb = mix(col, acc, veins) * (0.45 + ndl * 0.7);
  } else if (m < 4.5) {
    float grain = noise(vec2(p.x * 8.0, p.y * 22.0 + p.z));
    float ring = sin((p.x + noise(p.yz) * 0.15) * 28.0) * 0.5 + 0.5;
    rgb = mix(col * 0.65, col, grain) * (0.35 + ndl * 0.75) + acc * ring * 0.12;
  } else if (m < 5.5) {
    float row = floor(p.y * 4.2);
    float shift = mod(row, 2.0) * 0.55;
    vec2 brick = vec2(fract(p.x * 2.1 + shift), fract(p.y * 4.2));
    float mortar = step(0.08, brick.x) * step(0.1, brick.y);
    float chip = noise(floor(p.xz * 3.0) + row);
    rgb = mix(acc * 0.45, col * (0.75 + chip * 0.4), mortar) * (0.4 + ndl * 0.7);
  } else if (m < 6.5) {
    float check = mod(floor(p.x * 3.0) + floor(p.z * 3.0) + floor(p.y * 3.0), 2.0);
    rgb = mix(col, acc, check) * (0.35 + ndl * 0.8);
  } else if (m < 7.5) {
    float n = fbm(p.xz * 2.4 + p.y);
    vec3 a = col;
    vec3 b = acc;
    vec3 c = mix(col, vec3(0.15, 0.18, 0.1), 0.55);
    rgb = mix(mix(a, b, smoothstep(0.35, 0.55, n)), c, smoothstep(0.62, 0.8, n));
    rgb *= 0.4 + ndl * 0.7;
  } else if (m < 8.5) {
    float scratch = smoothstep(0.72, 0.9, noise(vec2(p.x * 18.0, p.y * 3.0)));
    float dent = smoothstep(0.78, 0.95, noise(p.xz * 6.0));
    rgb = col * (0.25 + ndl * 0.85) * (1.0 - scratch * 0.45);
    rgb = mix(rgb, acc * 0.4, dent);
    rgb += acc * fres * 0.25;
  } else if (m < 9.5) {
    vec3 cell = floor(p * 7.0);
    float h = hash(cell.xy + cell.z);
    rgb = mix(col, acc, h) * (0.4 + ndl * 0.75);
  } else if (m < 10.5) {
    float gx = abs(fract(p.x * 2.5) - 0.5);
    float gy = abs(fract(p.y * 2.5) - 0.5);
    float gz = abs(fract(p.z * 2.5) - 0.5);
    float line = 1.0 - smoothstep(0.015, 0.05, min(min(gx, gy), gz));
    rgb = col * (0.15 + ndl * 0.35) + acc * line;
  } else if (m < 11.5) {
    vec2 hex = p.xz * 3.2;
    hex.x += mod(floor(hex.y), 2.0) * 0.5;
    vec2 cell = abs(fract(hex) - 0.5);
    float edge = smoothstep(0.42, 0.48, cell.x + cell.y * 0.6);
    rgb = mix(col * (0.3 + ndl * 0.5), acc, edge);
  } else if (m < 12.5) {
    float trace = step(0.82, noise(floor(p.xy * 6.0) + floor(p.z)));
    float run = fract(p.x * 2.0 - t * 0.8);
    rgb = col * 0.08 + acc * trace * (0.4 + run);
    rgb += acc * fres * 0.4;
  } else if (m < 13.5) {
    float spec = pow(clamp(dot(N, normalize(L + V)), 0.0, 1.0), 28.0);
    rgb = col * (0.25 + ndl * 0.45) + acc * spec + vec3(1.0, 0.9, 0.6) * spec;
  } else if (m < 14.5) {
    float hue = fbm(p.xz * 0.8 + t * 0.05) + fres;
    vec3 shift = 0.5 + 0.5 * cos(6.283 * (hue + vec3(0.0, 0.33, 0.67)));
    rgb = mix(col, shift, 0.75) * (0.35 + ndl * 0.6) + shift * fres;
  } else if (m < 15.5) {
    float facet = noise(floor(p * 4.0));
    rgb = mix(col, acc, facet) * (0.3 + ndl) + vec3(0.8, 0.95, 1.0) * pow(fres, 1.3);
    alpha *= 0.35 + fres * 0.8;
  } else if (m < 16.5) {
    float spec = pow(clamp(dot(reflect(-L, N), V), 0.0, 1.0), 40.0);
    rgb = col * 0.15 + acc * fres + vec3(1.0) * spec;
    alpha *= 0.12 + fres * 0.75;
  } else if (m < 17.5) {
    rgb = mix(col, acc, fres) * (0.25 + fres);
    alpha *= 0.08 + fres * 0.7;
  } else if (m < 18.5) {
    float edge = smoothstep(0.2, 0.85, fres);
    rgb = mix(col * 0.25, acc, edge);
    alpha *= 0.18 + edge * 0.85;
  } else if (m < 19.5) {
    float tube = pow(fres, 1.6);
    rgb = col * (0.05 + ndl * 0.15) + acc * tube * 1.8;
  } else if (m < 20.5) {
    float band = sin(p.y * 10.0 + t * 2.0) * 0.5 + 0.5;
    rgb = mix(col, acc, band) * (0.4 + fres);
    alpha *= 0.25 + band * 0.55;
  } else if (m < 21.5) {
    float scanline = 0.65 + 0.35 * sin(p.y * 48.0 + t * 6.0);
    float sweep = smoothstep(0.0, 0.08, abs(fract(p.y * 0.35 - t * 0.25) - 0.5));
    rgb = acc * fres * 1.3 + col * scanline * 0.45;
    rgb += acc * (1.0 - sweep) * 0.8;
    alpha *= 0.2 + fres * 0.85;
  } else if (m < 22.5) {
    float hexn = noise(p.xz * 5.0 + t * 0.3);
    float shield = smoothstep(0.2, 0.8, fres) + step(0.72, hexn) * fres;
    rgb = acc * shield + col * 0.15;
    alpha *= 0.12 + shield;
  } else if (m < 23.5) {
    float sweep = smoothstep(0.45, 0.5, fract(p.y * 0.8 - t * 0.35));
    rgb = col * 0.1 + acc * (fres + sweep);
    alpha *= 0.15 + fres * 0.5 + sweep * 0.6;
  } else if (m < 24.5) {
    float n = fbm(p.xy * 1.6 + t * 0.15);
    vec3 hot = mix(col, acc, n);
    rgb = hot * (0.6 + fres) + acc * pow(n, 2.0);
    alpha *= 0.45 + n * 0.5;
  } else if (m < 25.5) {
    float core = pow(1.0 - fres, 2.0);
    float arc = step(0.78, noise(vec2(atan(N.x, N.z) * 2.0, p.y * 3.0 - t)));
    rgb = col * core + acc * (fres + arc);
    alpha *= 0.35 + fres * 0.6;
  } else if (m < 26.5) {
    float wave = 0.5 + 0.5 * sin(t * 3.0 + p.y * 4.0);
    rgb = col * (0.2 + ndl * 0.5) + acc * fres * wave * 1.7;
  } else if (m < 27.5) {
    float swirl = fbm(vec2(atan(p.x, p.z) * 1.4, length(p.xz) * 3.0 - t * 0.4));
    rgb = mix(col, acc, swirl) * (0.5 + fres);
    alpha *= 0.4 + swirl * 0.55;
  } else if (m < 28.5) {
    float slice = step(0.82, hash(vec2(floor(p.y * 14.0), floor(t * 8.0))));
    float shift = slice * (hash(vec2(p.y, t)) - 0.5);
    rgb = mix(col, acc, slice) * (0.3 + ndl * 0.7);
    rgb.r += shift;
    rgb += acc * fres * slice;
  } else if (m < 29.5) {
    float column = fract(p.x * 3.0 + noise(vec2(p.z, floor(t * 6.0))) );
    float rain = step(0.72, hash(vec2(floor(p.x * 8.0), floor(p.y * 10.0 - t * 6.0))));
    rgb = col * 0.08 + acc * rain * (0.4 + column);
  } else if (m < 30.5) {
    float ang = atan(p.x, p.z);
    float sweep = smoothstep(0.02, 0.0, abs(fract((ang / 6.283) - t * 0.15) - 0.02));
    float rings = smoothstep(0.92, 1.0, fract(length(p.xz) * 1.6));
    rgb = col * (0.12 + ndl * 0.2) + acc * (sweep + rings);
  } else if (m < 31.5) {
    float glyph = step(0.8, noise(floor(p.xz * 5.0) + floor(p.y * 2.0)));
    float glow = 0.5 + 0.5 * sin(t * 2.0 + p.y);
    rgb = col * (0.2 + ndl * 0.45) + acc * glyph * glow;
  } else if (m < 32.5) {
    float n = fbm(p.xz * 1.8 + vec2(0.0, t * 0.25));
    float hot = smoothstep(0.45, 0.8, n);
    rgb = mix(col * 0.25, acc, hot) + vec3(1.0, 0.7, 0.2) * pow(hot, 3.0);
    rgb *= 0.7 + ndl * 0.4;
  } else if (m < 33.5) {
    float rip = sin(length(p.xz) * 8.0 - t * 2.4) * 0.5 + 0.5;
    float spec = pow(clamp(dot(N, normalize(L + V)), 0.0, 1.0), 50.0);
    rgb = mix(col, acc, rip * 0.35) * (0.35 + ndl * 0.4) + vec3(0.85, 0.95, 1.0) * spec;
    alpha *= 0.45 + fres * 0.4;
  } else if (m < 34.5) {
    float spark = step(0.86, hash(floor(p * 9.0) + floor(t * 10.0)));
    rgb = col * (0.15 + ndl * 0.35) + acc * (fres + spark);
  } else if (m < 35.5) {
    float frost = fbm(p.xz * 3.0 + p.y);
    rgb = mix(col, vec3(1.0), frost * 0.55) * (0.55 + ndl * 0.5) + acc * fres * 0.4;
  } else if (m < 36.5) {
    float clump = fbm(p.xz * 3.4 + p.y * 0.5);
    rgb = mix(col * 0.45, acc, smoothstep(0.4, 0.75, clump)) * (0.4 + ndl * 0.7);
  } else if (m < 37.5) {
    float flame = fbm(vec2(p.x * 2.0, p.y * 1.4 - t * 0.8));
    rgb = mix(col, acc, flame) * (0.4 + flame);
    rgb += vec3(1.0, 0.45, 0.1) * pow(flame, 2.0);
    alpha *= 0.25 + flame;
  } else if (m < 38.5) {
    float crack = smoothstep(0.55, 0.75, fbm(p.xz * 2.6));
    float spec = pow(ndl, 8.0);
    rgb = mix(col, vec3(0.9, 0.97, 1.0), crack) * (0.45 + ndl * 0.4) + acc * spec;
    alpha *= 0.4 + fres * 0.45;
  } else if (m < 39.5) {
    float drip = fbm(p.xy * 2.0 + vec2(0.0, -t * 0.2));
    rgb = mix(col * 0.3, acc, drip) * (0.5 + fres * 0.6);
    rgb += acc * step(0.78, drip);
  } else {
    float edge = fbm(p.xz * 3.0 + t * 0.15);
    float keep = smoothstep(0.25, 0.55, edge + ndl * 0.2);
    rgb = col * (0.3 + ndl * 0.7);
    alpha *= keep;
  }

  if (alpha < 0.03) discard;
  gl_FragColor = vec4(rgb, clamp(alpha, 0.0, 1.0));
}
`;

export function createGameMaterial(id: ShaderId): THREE.ShaderMaterial {
  const meta = shaderMeta(id);
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: gameTime,
      uMode: { value: meta.mode },
      uColor: { value: new THREE.Color("#ffffff") },
      uAccent: { value: new THREE.Color("#ffb15a") },
      uOpacity: { value: 1 },
    },
    vertexShader: vertex,
    fragmentShader: fragment,
    transparent: meta.transparent,
    depthWrite: !meta.transparent,
    side: meta.transparent ? THREE.DoubleSide : THREE.FrontSide,
    toneMapped: !meta.raw,
  });
}

export function retint(material: THREE.ShaderMaterial, id: ShaderId, color: string, accent: string, opacity: number) {
  const meta = shaderMeta(id);
  material.uniforms.uMode.value = meta.mode;
  (material.uniforms.uColor.value as THREE.Color).set(color);
  (material.uniforms.uAccent.value as THREE.Color).set(accent || color);
  material.uniforms.uOpacity.value = opacity;
  const seeThrough = meta.transparent || opacity < 0.995;
  material.transparent = seeThrough;
  material.depthWrite = !seeThrough;
  material.side = seeThrough ? THREE.DoubleSide : THREE.FrontSide;
  material.toneMapped = !meta.raw;
}
