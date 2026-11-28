/**
 * Parametric generators that produce a ready mesh rather than editing one.
 *
 * Gears are built from a toothed ring profile extruded along Y, with an optional
 * bore. Racks reuse the same module but grow as a bar of boxes so the profile
 * never needs a non-convex triangulation. Ropes are swept tubes along a sagging
 * curve, which is a parabola rather than a true catenary but reads the same at
 * prop scale.
 */

import type { PolyMesh } from "./lowpoly";

export const GEAR_STYLES = ["spur", "bevel", "rack", "chain"] as const;
export type GearStyle = (typeof GEAR_STYLES)[number];

export function isGearStyle(value: string): value is GearStyle {
  return (GEAR_STYLES as readonly string[]).includes(value);
}

type Vec3 = [number, number, number];

export type GearOptions = {
  style?: GearStyle;
  teeth?: number;
  radius?: number;
  thickness?: number;
  /** Bore radius as a fraction of radius, 0 to 0.65. */
  bore?: number;
};

export type RopeOptions = {
  from?: Vec3;
  to?: Vec3;
  radius?: number;
  sag?: number;
  twist?: number;
  segments?: number;
  sides?: number;
};

export type GeneratorResult = { mesh: PolyMesh } | { error: string };

function clamp(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === "number" && Number.isFinite(value) ? value : fallback;
  return Math.min(max, Math.max(min, n));
}

function clean(value: number): number {
  return value === 0 ? 0 : value;
}

function ringPoint(radius: number, angle: number, y: number): Vec3 {
  return [clean(Math.cos(angle) * radius), y, clean(Math.sin(angle) * radius)];
}

function crossOf(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function normalized(v: Vec3): Vec3 {
  const length = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / length, v[1] / length, v[2] / length];
}

export function gearMesh(options: GearOptions = {}): GeneratorResult {
  const style: GearStyle = options.style && isGearStyle(options.style) ? options.style : "spur";
  const teeth = Math.round(clamp(options.teeth, 6, 48, 16));
  const radius = clamp(options.radius, 0.1, 2, 0.35);
  const thickness = clamp(options.thickness, 0.02, 0.6, 0.1);
  const bore = clamp(options.bore, 0, 0.65, 0.25) * radius;

  if (style === "chain") {
    // A closed loop of interlocking links: even links lie flat in the loop
    // plane and odd links stand upright, so each pair hooks through its
    // neighbours like a real chain. radius is the loop radius, teeth the link
    // count, and thickness the wire diameter; bore is unused.
    const links = Math.round(clamp(options.teeth, 6, 48, 16));
    const loopRadius = clamp(options.radius, 0.1, 2, 0.35);
    const wire = clamp(options.thickness, 0.02, 0.6, 0.1) * 0.3;
    const steps = 10;
    const sides = 6;
    const pitch = (Math.PI * 2 * loopRadius) / links;
    const halfLength = pitch * 0.62;
    const halfWidth = Math.max(wire * 2.2, pitch * 0.3);
    const lift = halfWidth + wire;
    const positions: number[] = [];
    const indices: number[] = [];
    for (let link = 0; link < links; link += 1) {
      const angle = (link / links) * Math.PI * 2;
      const centre: Vec3 = [Math.cos(angle) * loopRadius, lift, Math.sin(angle) * loopRadius];
      const tangent: Vec3 = [-Math.sin(angle), 0, Math.cos(angle)];
      const radial: Vec3 = [Math.cos(angle), 0, Math.sin(angle)];
      const wide: Vec3 = link % 2 === 0 ? radial : [0, 1, 0];
      const plane = normalized(crossOf(tangent, wide));
      const rings: number[][] = [];
      for (let s = 0; s < steps; s += 1) {
        const t = (s / steps) * Math.PI * 2;
        const cos = Math.cos(t) * halfLength;
        const sin = Math.sin(t) * halfWidth;
        const centreAt: Vec3 = [
          centre[0] + tangent[0] * cos + wide[0] * sin,
          centre[1] + tangent[1] * cos + wide[1] * sin,
          centre[2] + tangent[2] * cos + wide[2] * sin,
        ];
        const direction = normalized([
          tangent[0] * -Math.sin(t) * halfLength + wide[0] * Math.cos(t) * halfWidth,
          tangent[1] * -Math.sin(t) * halfLength + wide[1] * Math.cos(t) * halfWidth,
          tangent[2] * -Math.sin(t) * halfLength + wide[2] * Math.cos(t) * halfWidth,
        ]);
        const normalA = normalized(crossOf(direction, plane));
        const normalB = crossOf(direction, normalA);
        const ring: number[] = [];
        for (let k = 0; k < sides; k += 1) {
          const ringCos = Math.cos((k / sides) * Math.PI * 2);
          const ringSin = Math.sin((k / sides) * Math.PI * 2);
          ring.push(positions.length / 3);
          positions.push(
            clean(centreAt[0] + (normalA[0] * ringCos + normalB[0] * ringSin) * wire),
            clean(centreAt[1] + (normalA[1] * ringCos + normalB[1] * ringSin) * wire),
            clean(centreAt[2] + (normalA[2] * ringCos + normalB[2] * ringSin) * wire),
          );
        }
        rings.push(ring);
      }
      for (let s = 0; s < steps; s += 1) {
        const current = rings[s];
        const next = rings[(s + 1) % steps];
        for (let k = 0; k < sides; k += 1) {
          const k2 = (k + 1) % sides;
          indices.push(current[k], next[k], next[k2]);
          indices.push(current[k], next[k2], current[k2]);
        }
      }
    }
    // The lowest tube sample misses the exact bottom of each oval, so seat the
    // finished loop on y = 0 instead of trusting the analytic lift.
    let minY = Infinity;
    for (let i = 1; i < positions.length; i += 3) minY = Math.min(minY, positions[i]);
    if (Number.isFinite(minY) && minY !== 0) {
      for (let i = 1; i < positions.length; i += 3) positions[i] = clean(positions[i] - minY);
    }
    return { mesh: { positions, indices } };
  }

  if (style === "rack") {
    const pitch = (2 * Math.PI * radius) / teeth;
    const length = pitch * teeth;
    const baseHeight = radius * 0.5;
    const toothHeight = radius * 0.4;
    const toothWidth = pitch * 0.5;
    const positions: number[] = [];
    const indices: number[] = [];
    const box = (cx: number, cy: number, cz: number, sx: number, sy: number, sz: number) => {
      const offset = positions.length / 3;
      const hx = sx / 2;
      const hy = sy / 2;
      const hz = sz / 2;
      for (const [x, y, z] of [
        [-hx, -hy, -hz],
        [hx, -hy, -hz],
        [hx, hy, -hz],
        [-hx, hy, -hz],
        [-hx, -hy, hz],
        [hx, -hy, hz],
        [hx, hy, hz],
        [-hx, hy, hz],
      ]) {
        positions.push(cx + x, cy + y, cz + z);
      }
      for (const [a, b, c] of [
        [0, 2, 1],
        [0, 3, 2],
        [4, 5, 6],
        [4, 6, 7],
        [0, 1, 5],
        [0, 5, 4],
        [3, 7, 6],
        [3, 6, 2],
        [0, 4, 7],
        [0, 7, 3],
        [1, 2, 6],
        [1, 6, 5],
      ]) {
        indices.push(offset + a, offset + b, offset + c);
      }
    };
    box(length / 2, baseHeight / 2, 0, length, baseHeight, thickness);
    for (let t = 0; t < teeth; t += 1) {
      box((t + 0.5) * pitch, baseHeight + toothHeight / 2 - 0.01, 0, toothWidth, toothHeight, thickness * 0.94);
    }
    return { mesh: { positions, indices } };
  }

  const step = (Math.PI * 2) / teeth;
  const root = radius * (style === "bevel" ? 0.72 : 0.82);
  const rise = style === "bevel" ? 0.24 : 0.16;
  const tipEnd = style === "bevel" ? 0.36 : 0.44;
  const outer: Vec3[] = [];
  for (let t = 0; t < teeth; t += 1) {
    const a0 = t * step;
    outer.push(ringPoint(root, a0, 0));
    outer.push(ringPoint(radius, a0 + step * rise, 0));
    outer.push(ringPoint(radius, a0 + step * tipEnd, 0));
    outer.push(ringPoint(root, a0 + step * 0.6, 0));
  }
  const ring = outer.length;
  const positions: number[] = [];
  const indices: number[] = [];

  const outerBottom = 0;
  const outerTop = ring;
  const innerBottom = ring * 2;
  const innerTop = ring * 3;
  // Vertex blocks must match the index offsets below: all bottoms, then all
  // tops. Interleaving them here silently wires walls to the wrong ring.
  for (const point of outer) positions.push(point[0], 0, point[2]);
  for (const point of outer) positions.push(point[0], thickness, point[2]);
  if (bore > 1e-4) {
    const inner: Vec3[] = [];
    for (let i = 0; i < ring; i += 1) inner.push(ringPoint(bore, (i / ring) * Math.PI * 2, 0));
    for (const point of inner) positions.push(point[0], 0, point[2]);
    for (const point of inner) positions.push(point[0], thickness, point[2]);
  }

  for (let i = 0; i < ring; i += 1) {
    const next = (i + 1) % ring;
    // Outer wall, outward.
    indices.push(outerBottom + i, outerTop + i, outerTop + next);
    indices.push(outerBottom + i, outerTop + next, outerBottom + next);
    if (bore > 1e-4) {
      // Bore wall faces the axis, so its winding is reversed.
      indices.push(innerBottom + i, innerBottom + next, innerTop + next);
      indices.push(innerBottom + i, innerTop + next, innerTop + i);
      // Annulus caps.
      indices.push(outerTop + i, innerTop + i, innerTop + next);
      indices.push(outerTop + i, innerTop + next, outerTop + next);
      indices.push(outerBottom + i, innerBottom + next, innerBottom + i);
      indices.push(outerBottom + i, outerBottom + next, innerBottom + next);
    }
  }
  if (bore <= 1e-4) {
    const centreBottom = positions.length / 3;
    positions.push(0, 0, 0);
    const centreTop = positions.length / 3;
    positions.push(0, thickness, 0);
    for (let i = 0; i < ring; i += 1) {
      const next = (i + 1) % ring;
      indices.push(centreBottom, outerBottom + i, outerBottom + next);
      indices.push(centreTop, outerTop + next, outerTop + i);
    }
  }

  return { mesh: { positions, indices } };
}

export function ropeMesh(options: RopeOptions = {}): GeneratorResult {
  const from = options.from ?? [-0.6, 0.8, 0];
  const to = options.to ?? [0.6, 0.8, 0];
  if (!Array.isArray(from) || from.length < 3 || !Array.isArray(to) || to.length < 3) {
    return { error: "rope needs from and to as [x, y, z]" };
  }
  const distance = Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]);
  if (distance < 1e-3) return { error: "rope ends are in the same place" };
  const radius = clamp(options.radius, 0.005, 0.4, 0.03);
  const sag = clamp(options.sag, 0, 3, 0.25);
  const twist = clamp(options.twist, -720, 720, 90);
  const segments = Math.round(clamp(options.segments, 3, 64, 16));
  const sides = Math.round(clamp(options.sides, 4, 16, 6));

  const positions: number[] = [];
  const indices: number[] = [];
  const up: Vec3 = Math.abs(to[1] - from[1]) / distance > 0.9 ? [1, 0, 0] : [0, 1, 0];

  const centreAt = (t: number): Vec3 => {
    const x = from[0] + (to[0] - from[0]) * t;
    const y = from[1] + (to[1] - from[1]) * t - sag * 4 * t * (1 - t);
    const z = from[2] + (to[2] - from[2]) * t;
    return [clean(x), clean(y), clean(z)];
  };

  const ringIndices: number[][] = [];
  for (let s = 0; s <= segments; s += 1) {
    const t = s / segments;
    const centre = centreAt(t);
    const ahead = centreAt(Math.min(1, t + 0.01));
    const behind = centreAt(Math.max(0, t - 0.01));
    const tangent: Vec3 = [ahead[0] - behind[0], ahead[1] - behind[1], ahead[2] - behind[2]];
    const length = Math.hypot(...tangent) || 1;
    tangent[0] /= length;
    tangent[1] /= length;
    tangent[2] /= length;
    const side: Vec3 = [
      tangent[1] * up[2] - tangent[2] * up[1],
      tangent[2] * up[0] - tangent[0] * up[2],
      tangent[0] * up[1] - tangent[1] * up[0],
    ];
    const sideLength = Math.hypot(...side) || 1;
    side[0] /= sideLength;
    side[1] /= sideLength;
    side[2] /= sideLength;
    const normal: Vec3 = [
      side[1] * tangent[2] - side[2] * tangent[1],
      side[2] * tangent[0] - side[0] * tangent[2],
      side[0] * tangent[1] - side[1] * tangent[0],
    ];
    const twistAt = (twist * Math.PI) / 180 * t;
    const ring: number[] = [];
    for (let k = 0; k < sides; k += 1) {
      const angle = (k / sides) * Math.PI * 2 + twistAt;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      ring.push(positions.length / 3);
      positions.push(
        clean(centre[0] + (side[0] * cos + normal[0] * sin) * radius),
        clean(centre[1] + (side[1] * cos + normal[1] * sin) * radius),
        clean(centre[2] + (side[2] * cos + normal[2] * sin) * radius),
      );
    }
    ringIndices.push(ring);
  }

  for (let s = 0; s < segments; s += 1) {
    const current = ringIndices[s];
    const next = ringIndices[s + 1];
    for (let k = 0; k < sides; k += 1) {
      const k2 = (k + 1) % sides;
      indices.push(current[k], next[k], next[k2]);
      indices.push(current[k], next[k2], current[k2]);
    }
  }

  for (const [ring, forward] of [
    [ringIndices[0], false],
    [ringIndices[segments], true],
  ] as const) {
    const at = ring === ringIndices[0] ? 0 : segments;
    const centre = centreAt(at / segments);
    const centreIndex = positions.length / 3;
    positions.push(centre[0], centre[1], centre[2]);
    for (let k = 0; k < sides; k += 1) {
      const k2 = (k + 1) % sides;
      if (forward) indices.push(centreIndex, ring[k], ring[k2]);
      else indices.push(centreIndex, ring[k2], ring[k]);
    }
  }

  return { mesh: { positions, indices } };
}
