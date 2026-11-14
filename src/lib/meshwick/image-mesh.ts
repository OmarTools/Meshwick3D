/**
 * Turn a PNG silhouette into a Meshwick poly mesh.
 *
 * The image plane is XZ and the extrusion runs up the Y axis, so the result
 * seats on the ground like every other Meshwick node. Colours are sampled per cell
 * and written as vertex colours, which keeps the model paintable and exports as
 * glTF COLOR_0.
 */

import { decimateMesh } from "./decimate";
import { paletteMesh } from "./image-ops";
import { MAX_POLY_TRIANGLES, MAX_POLY_VERTICES, type PolyMesh } from "./lowpoly";
import { decodePngData } from "./png";

export const IMAGE_MODES = ["relief", "flat", "smooth", "bevel", "balloon", "voxel", "voxel-stack", "contour", "lowpoly", "origami"] as const;
export type ImageMode = (typeof IMAGE_MODES)[number];

export function isImageMode(value: string): value is ImageMode {
  return (IMAGE_MODES as readonly string[]).includes(value);
}

export type ImageMeshOptions = {
  mode?: ImageMode;
  /** Longest side in metres. */
  size?: number;
  /** Extrusion depth in metres. */
  thickness?: number;
  /** Grid cells along the longest image side. */
  resolution?: number;
  /** Alpha cutoff, 1..255. */
  threshold?: number;
  /** Alpha erosion passes, 0..6. */
  erosion?: number;
  /** Balloon inflation exponent, 0.5..4. Higher values pull the peak inward. */
  inflate?: number;
  /** Balloon only: seam-crinkle strength near the silhouette, 0..1. */
  seam?: number;
  /** Balloon only: raise the silhouette into a welded membrane rim, 0..1. */
  weld?: number;
  /** Height-field relaxation passes, 0..8. Smooth mode defaults to 4. */
  smoothingSteps?: number;
  /** Bevel width as a fraction of one grid cell, 0..0.9. Default 0.35. */
  bevel?: number;
  /** Keep this fraction of triangles, 0.02..0.98. Lowpoly defaults to 0.35. */
  decimate?: number;
  /** Optional hex palette for vertex colours. */
  palette?: string[];
};

export type ImageMesh = {
  mesh: PolyMesh;
  cols: number;
  rows: number;
  cells: number;
  tris: number;
  width: number;
  height: number;
};

export type ImageMeshResult = { ok: true; result: ImageMesh } | { ok: false; note: string };

type Grid = {
  cols: number;
  rows: number;
  solid: Uint8Array;
  r: Float32Array;
  g: Float32Array;
  b: Float32Array;
  lum: Float32Array;
};

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === "number" && Number.isFinite(value) ? value : fallback;
  return Math.min(max, Math.max(min, n));
}

function sampleGrid(
  image: { width: number; height: number; data: Uint8ClampedArray },
  cols: number,
  rows: number,
  threshold: number,
): Grid {
  const grid: Grid = {
    cols,
    rows,
    solid: new Uint8Array(cols * rows),
    r: new Float32Array(cols * rows),
    g: new Float32Array(cols * rows),
    b: new Float32Array(cols * rows),
    lum: new Float32Array(cols * rows),
  };
  for (let row = 0; row < rows; row += 1) {
    const y0 = Math.floor((row * image.height) / rows);
    const y1 = Math.max(y0 + 1, Math.floor(((row + 1) * image.height) / rows));
    for (let col = 0; col < cols; col += 1) {
      const x0 = Math.floor((col * image.width) / cols);
      const x1 = Math.max(x0 + 1, Math.floor(((col + 1) * image.width) / cols));
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let count = 0;
      for (let y = y0; y < y1 && y < image.height; y += 1) {
        for (let x = x0; x < x1 && x < image.width; x += 1) {
          const o = (y * image.width + x) * 4;
          r += image.data[o];
          g += image.data[o + 1];
          b += image.data[o + 2];
          a += image.data[o + 3];
          count += 1;
        }
      }
      if (!count) continue;
      const cell = row * cols + col;
      r /= count;
      g /= count;
      b /= count;
      a /= count;
      grid.r[cell] = r / 255;
      grid.g[cell] = g / 255;
      grid.b[cell] = b / 255;
      grid.lum[cell] = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
      grid.solid[cell] = a >= threshold ? 1 : 0;
    }
  }
  return grid;
}

function erodeSolid(grid: Grid): Grid {
  const { cols, rows, solid } = grid;
  if (cols < 3 || rows < 3) return grid;
  const next = new Uint8Array(solid.length);
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const cell = row * cols + col;
      if (!solid[cell]) continue;
      if (col === 0 || col === cols - 1 || row === 0 || row === rows - 1) continue;
      if (solid[cell - 1] && solid[cell + 1] && solid[cell - cols] && solid[cell + cols]) next[cell] = 1;
    }
  }
  return { ...grid, solid: next };
}

/** Trim fully transparent margins so the subject fills the model. */
function cropGrid(grid: Grid): Grid {
  const { cols, rows, solid } = grid;
  let minX = cols;
  let maxX = -1;
  let minY = rows;
  let maxY = -1;
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      if (!solid[row * cols + col]) continue;
      if (col < minX) minX = col;
      if (col > maxX) maxX = col;
      if (row < minY) minY = row;
      if (row > maxY) maxY = row;
    }
  }
  if (maxX < minX || maxY < minY) return grid;
  if (minX === 0 && minY === 0 && maxX === cols - 1 && maxY === rows - 1) return grid;
  const nextCols = maxX - minX + 1;
  const nextRows = maxY - minY + 1;
  const next: Grid = {
    cols: nextCols,
    rows: nextRows,
    solid: new Uint8Array(nextCols * nextRows),
    r: new Float32Array(nextCols * nextRows),
    g: new Float32Array(nextCols * nextRows),
    b: new Float32Array(nextCols * nextRows),
    lum: new Float32Array(nextCols * nextRows),
  };
  for (let row = 0; row < nextRows; row += 1) {
    for (let col = 0; col < nextCols; col += 1) {
      const from = (row + minY) * cols + (col + minX);
      const to = row * nextCols + col;
      next.solid[to] = solid[from];
      next.r[to] = grid.r[from];
      next.g[to] = grid.g[from];
      next.b[to] = grid.b[from];
      next.lum[to] = grid.lum[from];
    }
  }
  return next;
}

function chamferDistance(grid: Grid): { distance: Float32Array; max: number } {
  const { cols, rows, solid } = grid;
  const distance = new Float32Array(solid.length);
  const INF = 1e6;
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const cell = row * cols + col;
      if (!solid[cell]) continue;
      // Silhouette edges are the source of the field; a full-bleed mask still
      // has a border, so mark those cells as zero distance rather than relying
      // on transparent neighbours.
      const edge = col === 0 || col === cols - 1 || row === 0 || row === rows - 1 || !solid[cell - 1] || !solid[cell + 1] || !solid[cell - cols] || !solid[cell + cols];
      distance[cell] = edge ? 0 : INF;
    }
  }
  const diagonal = 1.41421356;
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const cell = row * cols + col;
      if (!distance[cell]) continue;
      let best = distance[cell];
      if (col > 0) best = Math.min(best, distance[cell - 1] + 1);
      if (row > 0) {
        best = Math.min(best, distance[cell - cols] + 1);
        if (col > 0) best = Math.min(best, distance[cell - cols - 1] + diagonal);
        if (col < cols - 1) best = Math.min(best, distance[cell - cols + 1] + diagonal);
      }
      distance[cell] = best;
    }
  }
  for (let row = rows - 1; row >= 0; row -= 1) {
    for (let col = cols - 1; col >= 0; col -= 1) {
      const cell = row * cols + col;
      if (!distance[cell]) continue;
      let best = distance[cell];
      if (col < cols - 1) best = Math.min(best, distance[cell + 1] + 1);
      if (row < rows - 1) {
        best = Math.min(best, distance[cell + cols] + 1);
        if (col < cols - 1) best = Math.min(best, distance[cell + cols + 1] + diagonal);
        if (col > 0) best = Math.min(best, distance[cell + cols - 1] + diagonal);
      }
      distance[cell] = best;
    }
  }
  let max = 0;
  for (let i = 0; i < solid.length; i += 1) {
    if (solid[i] && Number.isFinite(distance[i])) max = Math.max(max, distance[i]);
  }
  return { distance, max: max || 1 };
}

function heightsFor(
  grid: Grid,
  mode: ImageMode,
  thickness: number,
  cellSize: number,
  distance: { distance: Float32Array; max: number },
  inflate: number,
  seam: number,
  weld: number,
): Float32Array {
  const { solid, lum } = grid;
  const heights = new Float32Array(solid.length);
  const layerTarget = Math.min(12, Math.max(1, Math.round(thickness / Math.max(cellSize * 0.75, 1e-3))));
  for (let i = 0; i < solid.length; i += 1) {
    if (!solid[i]) continue;
    if (mode === "flat" || mode === "voxel" || mode === "bevel" || mode === "contour") {
      heights[i] = thickness;
    } else if (mode === "smooth") {
      heights[i] = thickness * (0.12 + 0.88 * lum[i]);
    } else if (mode === "relief" || mode === "lowpoly") {
      heights[i] = thickness * (0.12 + 0.88 * lum[i]);
    } else if (mode === "balloon") {
      const normalized = Math.min(1, distance.distance[i] / distance.max);
      let height = thickness * (0.05 + 0.95 * Math.pow(normalized, inflate));
      if (seam > 0) {
        // A noisy ring just inside the silhouette reads as the stitched seam.
        const col = i % grid.cols;
        const row = Math.floor(i / grid.cols);
        const ring = Math.max(0, 1 - Math.abs(normalized - 0.2) / 0.16);
        const ripple = 0.5 + 0.5 * Math.sin(col * 2.31 + row * 1.73 + Math.sin(col * 0.61) * 1.9);
        height += thickness * seam * ring * ripple * 0.22;
      }
      if (weld > 0) {
        // Hold a lip across the outer band so the balloon reads as a welded
        // membrane even when the source resolution is coarse.
        const rim = Math.max(0, 1 - normalized / 0.3);
        height = Math.max(height, thickness * weld * (0.45 + 0.55 * rim));
      }
      heights[i] = height;
    } else if (mode === "origami") {
      // Paper folds: luminance gives a shallow relief, and buildOrigami adds the
      // alternating diagonal creases on top.
      heights[i] = thickness * 0.4 * (0.2 + 0.8 * lum[i]);
    } else {
      const level = Math.min(layerTarget, 1 + Math.floor(lum[i] * layerTarget));
      heights[i] = (thickness * level) / layerTarget;
    }
  }
  return heights;
}

/** Relax the height field without moving the silhouette, so smooth mode keeps its footprint. */
function smoothHeights(grid: Grid, heights: Float32Array, steps: number): Float32Array {
  const { cols, rows, solid } = grid;
  let current = heights;
  for (let step = 0; step < steps; step += 1) {
    const next = new Float32Array(current.length);
    for (let row = 0; row < rows; row += 1) {
      for (let col = 0; col < cols; col += 1) {
        const cell = row * cols + col;
        if (!solid[cell]) continue;
        let total = current[cell] * 2;
        let count = 2;
        if (col > 0 && solid[cell - 1]) {
          total += current[cell - 1];
          count += 1;
        }
        if (col < cols - 1 && solid[cell + 1]) {
          total += current[cell + 1];
          count += 1;
        }
        if (row > 0 && solid[cell - cols]) {
          total += current[cell - cols];
          count += 1;
        }
        if (row < rows - 1 && solid[cell + cols]) {
          total += current[cell + cols];
          count += 1;
        }
        next[cell] = total / count;
      }
    }
    current = next;
  }
  return current;
}

function estimate(grid: Grid, mode: ImageMode): { verts: number; tris: number } {
  const { cols, rows, solid } = grid;
  let cells = 0;
  let edges = 0;
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const cell = row * cols + col;
      if (!solid[cell]) continue;
      cells += 1;
      if (col === 0 || !solid[cell - 1]) edges += 1;
      if (col === cols - 1 || !solid[cell + 1]) edges += 1;
      if (row === 0 || !solid[cell - cols]) edges += 1;
      if (row === rows - 1 || !solid[cell + cols]) edges += 1;
    }
  }
  if (mode === "voxel" || mode === "voxel-stack") {
    return { verts: cells * 8 + edges * 4, tris: cells * 4 + edges * 4 };
  }
  if (mode === "origami") {
    // Four triangles per cell (two front, two back), each with its own three
    // vertices so the renderer keeps hard faceted normals.
    return { verts: cells * 12, tris: cells * 4 };
  }
  const corners = Math.min((cols + 1) * (rows + 1), cells * 4);
  return { verts: corners * 2, tris: cells * 4 + edges * 2 };
}

function buildSurface(grid: Grid, heights: Float32Array, cellSize: number, bevel = 0): PolyMesh {
  const { cols, rows, solid, r, g, b } = grid;
  const stride = cols + 1;
  const cornerCount = stride * (rows + 1);
  const sumH = new Float32Array(cornerCount);
  const sumR = new Float32Array(cornerCount);
  const sumG = new Float32Array(cornerCount);
  const sumB = new Float32Array(cornerCount);
  const count = new Uint8Array(cornerCount);
  const insetX = new Float32Array(cornerCount);
  const insetZ = new Float32Array(cornerCount);

  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const cell = row * cols + col;
      if (!solid[cell]) continue;
      for (let dj = 0; dj <= 1; dj += 1) {
        for (let di = 0; di <= 1; di += 1) {
          const corner = (col + di) + (row + dj) * stride;
          sumH[corner] += heights[cell];
          sumR[corner] += r[cell];
          sumG[corner] += g[cell];
          sumB[corner] += b[cell];
          count[corner] += 1;
        }
      }
    }
  }

  if (bevel > 0) {
    // Pull exposed top corners toward the solid cells around them. One-cell
    // corners move diagonally; straight edges move perpendicular to the wall.
    for (let row = 0; row <= rows; row += 1) {
      for (let col = 0; col <= cols; col += 1) {
        let cells = 0;
        let sumX = 0;
        let sumZ = 0;
        for (let dj = -1; dj <= 0; dj += 1) {
          for (let di = -1; di <= 0; di += 1) {
            const c = col + di;
            const r = row + dj;
            if (c < 0 || c >= cols || r < 0 || r >= rows || !solid[r * cols + c]) continue;
            cells += 1;
            sumX += c + 0.5;
            sumZ += r + 0.5;
          }
        }
        if (cells < 1 || cells > 2) continue;
        const dx = sumX / cells - col;
        const dz = sumZ / cells - row;
        const length = Math.hypot(dx, dz);
        if (length < 1e-6) continue;
        const corner = col + row * stride;
        insetX[corner] = (dx / length) * bevel;
        insetZ[corner] = (dz / length) * bevel;
      }
    }
  }

  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const frontIndex = new Int32Array(cornerCount).fill(-1);
  const backIndex = new Int32Array(cornerCount).fill(-1);

  const addVertex = (col: number, row: number, front: boolean): number => {
    const corner = col + row * stride;
    const slot = front ? frontIndex : backIndex;
    if (slot[corner] >= 0) return slot[corner];
    const n = count[corner] || 1;
    const x = -((cols * cellSize) / 2) + col * cellSize;
    const z = -((rows * cellSize) / 2) + row * cellSize;
    const beveled = front && (insetX[corner] !== 0 || insetZ[corner] !== 0);
    const y = front ? Math.max(0, sumH[corner] / n - (beveled ? bevel : 0)) : 0;
    const index = positions.length / 3;
    positions.push(front ? x + insetX[corner] : x, y, front ? z + insetZ[corner] : z);
    colors.push(sumR[corner] / n, sumG[corner] / n, sumB[corner] / n);
    slot[corner] = index;
    return index;
  };

  const quad = (a: number, bIdx: number, c: number, d: number) => {
    indices.push(a, bIdx, c, a, c, d);
  };

  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const cell = row * cols + col;
      if (!solid[cell]) continue;
      const a = addVertex(col, row, true);
      const bIdx = addVertex(col + 1, row, true);
      const c = addVertex(col + 1, row + 1, true);
      const d = addVertex(col, row + 1, true);
      quad(a, d, c, bIdx);
      const ba = addVertex(col, row, false);
      const bb = addVertex(col + 1, row, false);
      const bc = addVertex(col + 1, row + 1, false);
      const bd = addVertex(col, row + 1, false);
      quad(ba, bb, bc, bd);

      if (col === 0 || !solid[cell - 1]) quad(ba, bd, d, a);
      if (col === cols - 1 || !solid[cell + 1]) quad(bb, bIdx, c, bc);
      if (row === 0 || !solid[cell - cols]) quad(ba, a, bIdx, bb);
      if (row === rows - 1 || !solid[cell + cols]) quad(bd, bc, c, d);
    }
  }

  return { positions, indices, colors };
}

type Point2 = [number, number];

function polygonArea(points: readonly Point2[]): number {
  let area = 0;
  for (let i = 0; i < points.length; i += 1) {
    const [x0, z0] = points[i];
    const [x1, z1] = points[(i + 1) % points.length];
    area += x0 * z1 - x1 * z0;
  }
  return area / 2;
}

function pointInTriangle(point: Point2, a: Point2, bPoint: Point2, c: Point2): boolean {
  const sign = (p: Point2, q: Point2, r: Point2) => (p[0] - r[0]) * (q[1] - r[1]) - (q[0] - r[0]) * (p[1] - r[1]);
  const d1 = sign(point, a, bPoint);
  const d2 = sign(point, bPoint, c);
  const d3 = sign(point, c, a);
  const negative = d1 < 0 || d2 < 0 || d3 < 0;
  const positive = d1 > 0 || d2 > 0 || d3 > 0;
  return !(negative && positive);
}

/** Ear clipping for a simple, counter-clockwise contour. */
function triangulatePolygon(points: readonly Point2[]): number[] {
  const remaining = points.map((_, index) => index);
  const triangles: number[] = [];
  let guard = 0;
  while (remaining.length > 3 && guard < points.length * points.length) {
    guard += 1;
    let clipped = false;
    for (let i = 0; i < remaining.length; i += 1) {
      const prev = remaining[(i + remaining.length - 1) % remaining.length];
      const current = remaining[i];
      const next = remaining[(i + 1) % remaining.length];
      const a = points[prev];
      const bPoint = points[current];
      const c = points[next];
      const cross = (bPoint[0] - a[0]) * (c[1] - bPoint[1]) - (bPoint[1] - a[1]) * (c[0] - bPoint[0]);
      if (cross <= 1e-9) continue;
      let contains = false;
      for (const other of remaining) {
        if (other === prev || other === current || other === next) continue;
        if (pointInTriangle(points[other], a, bPoint, c)) {
          contains = true;
          break;
        }
      }
      if (contains) continue;
      triangles.push(prev, current, next);
      remaining.splice(i, 1);
      clipped = true;
      break;
    }
    if (!clipped) break;
  }
  if (remaining.length === 3) triangles.push(remaining[0], remaining[1], remaining[2]);
  else if (remaining.length > 3) {
    for (let i = 1; i + 1 < remaining.length; i += 1) triangles.push(remaining[0], remaining[i], remaining[i + 1]);
  }
  return triangles;
}

/** Trace the alpha silhouette at 0.5 with marching squares, then extrude the loops. */
function buildContour(grid: Grid, cellSize: number, thickness: number): PolyMesh {
  const { cols, rows, solid, r, g, b } = grid;
  const baseX = -((cols * cellSize) / 2);
  const baseZ = -((rows * cellSize) / 2);
  const points = new Map<string, Point2>();
  const adjacency = new Map<string, string[]>();
  const key = (point: Point2) => `${point[0].toFixed(5)},${point[1].toFixed(5)}`;
  const addSegment = (a: Point2, bPoint: Point2) => {
    const ka = key(a);
    const kb = key(bPoint);
    if (ka === kb) return;
    points.set(ka, a);
    points.set(kb, bPoint);
    const aList = adjacency.get(ka) ?? [];
    const bList = adjacency.get(kb) ?? [];
    if (!aList.includes(kb)) aList.push(kb);
    if (!bList.includes(ka)) bList.push(ka);
    adjacency.set(ka, aList);
    adjacency.set(kb, bList);
  };
  const inside = (col: number, row: number) =>
    col >= 0 && col < cols && row >= 0 && row < rows && solid[row * cols + col] === 1 ? 1 : 0;

  for (let row = -1; row < rows; row += 1) {
    for (let col = -1; col < cols; col += 1) {
      const a = inside(col, row);
      const bBit = inside(col + 1, row);
      const c = inside(col + 1, row + 1);
      const d = inside(col, row + 1);
      const mask = a | (bBit << 1) | (c << 2) | (d << 3);
      if (mask === 0 || mask === 15) continue;
      const x0 = baseX + (col + 0.5) * cellSize;
      const x1 = x0 + cellSize;
      const z0 = baseZ + (row + 0.5) * cellSize;
      const z1 = z0 + cellSize;
      const top: Point2 = [(x0 + x1) / 2, z0];
      const right: Point2 = [x1, (z0 + z1) / 2];
      const bottom: Point2 = [(x0 + x1) / 2, z1];
      const left: Point2 = [x0, (z0 + z1) / 2];
      switch (mask) {
        case 1:
        case 14:
          addSegment(left, top);
          break;
        case 2:
        case 13:
          addSegment(top, right);
          break;
        case 3:
        case 12:
          addSegment(left, right);
          break;
        case 4:
        case 11:
          addSegment(right, bottom);
          break;
        case 5:
          addSegment(left, top);
          addSegment(right, bottom);
          break;
        case 6:
        case 9:
          addSegment(top, bottom);
          break;
        case 7:
        case 8:
          addSegment(left, bottom);
          break;
        case 10:
          addSegment(top, right);
          addSegment(bottom, left);
          break;
        default:
          break;
      }
    }
  }

  const loops: Point2[][] = [];
  const seen = new Set<string>();
  for (const start of adjacency.keys()) {
    if (seen.has(start)) continue;
    const loop: Point2[] = [];
    let current = start;
    while (current && !seen.has(current)) {
      seen.add(current);
      const point = points.get(current);
      if (point) loop.push(point);
      const next = (adjacency.get(current) ?? []).find((neighbor) => !seen.has(neighbor));
      if (!next) break;
      current = next;
    }
    if (loop.length >= 3) loops.push(loop);
  }

  const cleanLoop = (loop: Point2[]): Point2[] => {
    const deduped: Point2[] = [];
    for (const point of loop) {
      const last = deduped.at(-1);
      if (!last || Math.hypot(point[0] - last[0], point[1] - last[1]) > 1e-8) deduped.push(point);
    }
    if (deduped.length > 2 && Math.hypot(deduped[0][0] - deduped.at(-1)![0], deduped[0][1] - deduped.at(-1)![1]) < 1e-8) deduped.pop();
    let changed = true;
    while (changed && deduped.length > 3) {
      changed = false;
      for (let i = 0; i < deduped.length; i += 1) {
        const prev = deduped[(i + deduped.length - 1) % deduped.length];
        const point = deduped[i];
        const next = deduped[(i + 1) % deduped.length];
        const cross = (point[0] - prev[0]) * (next[1] - point[1]) - (point[1] - prev[1]) * (next[0] - point[0]);
        if (Math.abs(cross) < 1e-9) {
          deduped.splice(i, 1);
          changed = true;
          break;
        }
      }
    }
    return deduped;
  };

  const averageColor: [number, number, number] = [0, 0, 0];
  let colorCount = 0;
  for (let cell = 0; cell < solid.length; cell += 1) {
    if (!solid[cell]) continue;
    averageColor[0] += r[cell];
    averageColor[1] += g[cell];
    averageColor[2] += b[cell];
    colorCount += 1;
  }
  if (colorCount) {
    averageColor[0] /= colorCount;
    averageColor[1] /= colorCount;
    averageColor[2] /= colorCount;
  }
  const colorAt = (x: number, z: number): [number, number, number] => {
    const col = Math.min(cols - 1, Math.max(0, Math.floor((x - baseX) / cellSize)));
    const row = Math.min(rows - 1, Math.max(0, Math.floor((z - baseZ) / cellSize)));
    for (let radius = 0; radius <= 2; radius += 1) {
      for (let dz = -radius; dz <= radius; dz += 1) {
        for (let dx = -radius; dx <= radius; dx += 1) {
          const c = col + dx;
          const rr = row + dz;
          if (c < 0 || c >= cols || rr < 0 || rr >= rows) continue;
          const cell = rr * cols + c;
          if (solid[cell]) return [r[cell], g[cell], b[cell]];
        }
      }
    }
    return averageColor;
  };

  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  for (const raw of loops) {
    const loop = cleanLoop(raw);
    if (loop.length < 3) continue;
    const polygon = polygonArea(loop) < 0 ? [...loop].reverse() : loop;
    const triangles = triangulatePolygon(polygon);
    if (!triangles.length) continue;
    const base = positions.length / 3;
    const n = polygon.length;
    for (const [x, z] of polygon) {
      const [cr, cg, cb] = colorAt(x, z);
      positions.push(x, 0, z);
      colors.push(cr, cg, cb);
    }
    for (const [x, z] of polygon) {
      const [cr, cg, cb] = colorAt(x, z);
      positions.push(x, thickness, z);
      colors.push(cr, cg, cb);
    }
    for (let i = 0; i < triangles.length; i += 3) {
      const a = triangles[i];
      const bPoint = triangles[i + 1];
      const c = triangles[i + 2];
      indices.push(base + a, base + bPoint, base + c);
      indices.push(base + n + a, base + n + c, base + n + bPoint);
    }
    for (let i = 0; i < n; i += 1) {
      const j = (i + 1) % n;
      indices.push(base + i, base + n + i, base + n + j, base + i, base + n + j, base + j);
    }
  }
  return { positions, indices, colors };
}

function buildVoxel(grid: Grid, heights: Float32Array, cellSize: number): PolyMesh {
  const { cols, rows, solid, r, g, b } = grid;
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const cellCount = cols * rows;

  const sameColor = (a: number, bCell: number) => r[a] === r[bCell] && g[a] === g[bCell] && b[a] === b[bCell];
  const sameHeight = (a: number, bCell: number) => Math.abs(heights[a] - heights[bCell]) < 1e-6;

  /** Greedy rectangles over cells that share a height (or just a colour for the flat base). */
  const rectangles = (match: (a: number, bCell: number) => boolean): { col: number; row: number; w: number; h: number; cell: number }[] => {
    const seen = new Uint8Array(cellCount);
    const result: { col: number; row: number; w: number; h: number; cell: number }[] = [];
    for (let row = 0; row < rows; row += 1) {
      for (let col = 0; col < cols; col += 1) {
        const cell = row * cols + col;
        if (!solid[cell] || seen[cell]) continue;
        let w = 1;
        while (col + w < cols) {
          const next = cell + w;
          if (!solid[next] || seen[next] || !match(cell, next)) break;
          w += 1;
        }
        let h = 1;
        while (row + h < rows) {
          let ok = true;
          for (let x = 0; x < w; x += 1) {
            const next = cell + h * cols + x;
            if (!solid[next] || seen[next] || !match(cell, next)) {
              ok = false;
              break;
            }
          }
          if (!ok) break;
          h += 1;
        }
        for (let z = 0; z < h; z += 1) {
          for (let x = 0; x < w; x += 1) seen[cell + z * cols + x] = 1;
        }
        result.push({ col, row, w, h, cell });
      }
    }
    return result;
  };

  const vert = (x: number, y: number, z: number, cell: number) => {
    const index = positions.length / 3;
    positions.push(x, y, z);
    colors.push(r[cell], g[cell], b[cell]);
    return index;
  };

  const quad = (points: [number, number, number][], cell: number) => {
    const [a, bIdx, c, d] = points.map((point) => vert(point[0], point[1], point[2], cell));
    indices.push(a, bIdx, c, a, c, d);
  };

  // One rectangle per flat, same-colour top or bottom region instead of one quad per cell.
  for (const rect of rectangles((a, bCell) => sameHeight(a, bCell) && sameColor(a, bCell))) {
    const x0 = -((cols * cellSize) / 2) + rect.col * cellSize;
    const x1 = x0 + rect.w * cellSize;
    const z0 = -((rows * cellSize) / 2) + rect.row * cellSize;
    const z1 = z0 + rect.h * cellSize;
    const y = heights[rect.cell];
    quad([[x0, y, z0], [x0, y, z1], [x1, y, z1], [x1, y, z0]], rect.cell);
  }
  for (const rect of rectangles((a, bCell) => sameColor(a, bCell))) {
    const x0 = -((cols * cellSize) / 2) + rect.col * cellSize;
    const x1 = x0 + rect.w * cellSize;
    const z0 = -((rows * cellSize) / 2) + rect.row * cellSize;
    const z1 = z0 + rect.h * cellSize;
    quad([[x0, 0, z0], [x1, 0, z0], [x1, 0, z1], [x0, 0, z1]], rect.cell);
  }

  type Wall = { bottom: number; top: number; cell: number };
  const wallAt = (col: number, row: number, dx: number, dz: number): Wall | null => {
    const cell = row * cols + col;
    if (!solid[cell]) return null;
    const nextCol = col + dx;
    const nextRow = row + dz;
    const inside = nextCol >= 0 && nextCol < cols && nextRow >= 0 && nextRow < rows;
    const neighbour = inside ? nextRow * cols + nextCol : -1;
    const top = heights[cell];
    if (neighbour >= 0 && solid[neighbour] && heights[neighbour] >= top) return null;
    return { bottom: neighbour >= 0 && solid[neighbour] ? heights[neighbour] : 0, top, cell };
  };
  const sameWall = (a: Wall, bWall: Wall) =>
    Math.abs(a.bottom - bWall.bottom) < 1e-6 && Math.abs(a.top - bWall.top) < 1e-6 && sameColor(a.cell, bWall.cell);

  // Merge collinear exposed walls into runs. Left/right walls run along Z;
  // front/back walls run along X.
  const flush = (dir: 1 | 2 | 3 | 4, line: number, start: number, end: number, wall: Wall) => {
    const baseX = -((cols * cellSize) / 2);
    const baseZ = -((rows * cellSize) / 2);
    const run0 = start * cellSize;
    const run1 = (end + 1) * cellSize;
    if (dir === 1 || dir === 2) {
      const x = baseX + (line + (dir === 2 ? 1 : 0)) * cellSize;
      const z0 = baseZ + run0;
      const z1 = baseZ + run1;
      if (dir === 1) {
        quad([[x, wall.bottom, z0], [x, wall.bottom, z1], [x, wall.top, z1], [x, wall.top, z0]], wall.cell);
      } else {
        quad([[x, wall.bottom, z0], [x, wall.top, z0], [x, wall.top, z1], [x, wall.bottom, z1]], wall.cell);
      }
      return;
    }
    const z = baseZ + (line + (dir === 4 ? 1 : 0)) * cellSize;
    const x0 = baseX + run0;
    const x1 = baseX + run1;
    if (dir === 3) {
      quad([[x0, wall.bottom, z], [x0, wall.top, z], [x1, wall.top, z], [x1, wall.bottom, z]], wall.cell);
    } else {
      quad([[x0, wall.bottom, z], [x1, wall.bottom, z], [x1, wall.top, z], [x0, wall.top, z]], wall.cell);
    }
  };

  const scan = (dir: 1 | 2 | 3 | 4, lines: number, steps: number, dx: number, dz: number) => {
    for (let line = 0; line < lines; line += 1) {
      let run: { start: number; end: number; wall: Wall } | null = null;
      const endRun = () => {
        if (run) flush(dir, line, run.start, run.end, run.wall);
        run = null;
      };
      for (let step = 0; step < steps; step += 1) {
        const wall = dir === 1 || dir === 2 ? wallAt(line, step, dx, dz) : wallAt(step, line, dx, dz);
        if (wall && run && sameWall(run.wall, wall)) {
          run.end = step;
        } else {
          endRun();
          if (wall) run = { start: step, end: step, wall };
        }
      }
      endRun();
    }
  };

  scan(1, cols, rows, -1, 0);
  scan(2, cols, rows, 1, 0);
  scan(3, rows, cols, 0, -1);
  scan(4, rows, cols, 0, 1);

  return { positions, indices, colors };
}

function buildOrigami(grid: Grid, heights: Float32Array, cellSize: number): PolyMesh {
  const { cols, rows, solid, r, g, b } = grid;
  const stride = cols + 1;
  const cornerCount = stride * (rows + 1);
  const sumH = new Float32Array(cornerCount);
  const sumR = new Float32Array(cornerCount);
  const sumG = new Float32Array(cornerCount);
  const sumB = new Float32Array(cornerCount);
  const count = new Uint8Array(cornerCount);
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const cell = row * cols + col;
      if (!solid[cell]) continue;
      for (let dj = 0; dj <= 1; dj += 1) {
        for (let di = 0; di <= 1; di += 1) {
          const corner = col + di + (row + dj) * stride;
          sumH[corner] += heights[cell];
          sumR[corner] += r[cell];
          sumG[corner] += g[cell];
          sumB[corner] += b[cell];
          count[corner] += 1;
        }
      }
    }
  }

  // Deterministic per-corner hash so a bake is repeatable but the sheet is not
  // a perfect grid.
  const hash01 = (a: number, b: number) => {
    let h = Math.imul(a + 1, 374761393) ^ Math.imul(b + 1, 668265263);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
  };
  const cornerX = new Float32Array(cornerCount);
  const cornerY = new Float32Array(cornerCount);
  const cornerZ = new Float32Array(cornerCount);
  const cornerR = new Float32Array(cornerCount);
  const cornerG = new Float32Array(cornerCount);
  const cornerB = new Float32Array(cornerCount);
  const jitter = cellSize * 0.3;
  const fold = cellSize * 0.6;
  for (let row = 0; row <= rows; row += 1) {
    for (let col = 0; col <= cols; col += 1) {
      const corner = col + row * stride;
      const n = count[corner] || 1;
      cornerX[corner] = -((cols * cellSize) / 2) + col * cellSize + (hash01(col, row) - 0.5) * jitter;
      cornerZ[corner] = -((rows * cellSize) / 2) + row * cellSize + (hash01(row + 97, col + 31) - 0.5) * jitter;
      // A checkerboard of raised and sunken corners makes the alternating
      // diagonals read as folds rather than a flat triangulated sheet.
      cornerY[corner] = sumH[corner] / n + ((col + row) % 2 === 0 ? fold : -fold);
      cornerR[corner] = sumR[corner] / n;
      cornerG[corner] = sumG[corner] / n;
      cornerB[corner] = sumB[corner] / n;
    }
  }

  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const tri = (a: number, bIdx: number, c: number, back: boolean) => {
    const order = back ? [a, c, bIdx] : [a, bIdx, c];
    for (const corner of order) {
      const index = positions.length / 3;
      positions.push(cornerX[corner], cornerY[corner] - (back ? cellSize * 0.002 : 0), cornerZ[corner]);
      colors.push(cornerR[corner], cornerG[corner], cornerB[corner]);
      indices.push(index);
    }
  };

  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const cell = row * cols + col;
      if (!solid[cell]) continue;
      const c0 = col + row * stride;
      const c1 = c0 + 1;
      const c2 = c1 + stride;
      const c3 = c0 + stride;
      if ((col + row) % 2 === 0) {
        tri(c0, c3, c2, false);
        tri(c0, c2, c1, false);
        tri(c0, c3, c2, true);
        tri(c0, c2, c1, true);
      } else {
        tri(c0, c3, c1, false);
        tri(c1, c3, c2, false);
        tri(c0, c3, c1, true);
        tri(c1, c3, c2, true);
      }
    }
  }
  return { positions, indices, colors };
}

function finish(mesh: PolyMesh, grid: Grid, cellSize: number): ImageMesh {
  return {
    mesh,
    cols: grid.cols,
    rows: grid.rows,
    cells: grid.solid.reduce((total, value) => total + (value ? 1 : 0), 0),
    tris: mesh.indices.length / 3,
    width: grid.cols * cellSize,
    height: grid.rows * cellSize,
  };
}

export function imageToMesh(dataUrl: string, options: ImageMeshOptions = {}): ImageMeshResult {
  let image;
  try {
    image = decodePngData(dataUrl);
  } catch (error) {
    const reason = error instanceof Error ? error.message : "unreadable image";
    return { ok: false, note: `could not decode PNG: ${reason}` };
  }

  const mode = options.mode && isImageMode(options.mode) ? options.mode : "relief";
  const size = clampNumber(options.size, 0.2, 8, 2);
  const thickness = clampNumber(options.thickness, 0.02, 4, 0.35);
  const threshold = Math.round(clampNumber(options.threshold, 1, 255, 128));
  const erosion = Math.round(clampNumber(options.erosion, 0, 6, 0));
  const inflate = clampNumber(options.inflate, 0.5, 4, 1.25);
  const seam = clampNumber(options.seam, 0, 1, 0);
  const weld = clampNumber(options.weld, 0, 1, 0);
  const smoothingSteps = Math.round(clampNumber(options.smoothingSteps, 0, 8, mode === "smooth" ? 4 : 0));
  const decimateRatio = options.decimate === undefined && mode !== "lowpoly"
    ? null
    : clampNumber(options.decimate, 0.02, 0.98, 0.35);
  const palette = Array.isArray(options.palette) ? options.palette.filter((color): color is string => typeof color === "string") : [];
  // Origami duplicates vertices per face for hard normals and two-sided paper,
  // so four triangles per cell need a lower grid limit to stay in budget.
  const maxResolution = mode === "origami" ? Math.floor(Math.sqrt((MAX_POLY_VERTICES * 0.85) / 12)) : 64;
  const requested = Math.round(clampNumber(options.resolution, 8, Math.min(64, maxResolution), 40));

  let resolution = requested;
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const aspect = image.width / image.height;
    const cols = aspect >= 1 ? resolution : Math.max(4, Math.round(resolution * aspect));
    const rows = aspect >= 1 ? Math.max(4, Math.round(resolution / aspect)) : resolution;
    let grid = sampleGrid(image, cols, rows, threshold);
    for (let pass = 0; pass < erosion; pass += 1) grid = erodeSolid(grid);
    grid = cropGrid(grid);
    const filled = grid.solid.reduce((total, value) => total + (value ? 1 : 0), 0);
    if (!filled) return { ok: false, note: "no opaque pixels at this alpha threshold" };

    // Greedy voxels, contours, and lowpoly decimation are measured after they
    // are built; the exact caps below catch anything too dense.
    const postBudget = mode === "voxel" || mode === "voxel-stack" || mode === "contour" || mode === "lowpoly";
    const budget = postBudget ? null : estimate(grid, mode);
    if (budget && (budget.verts > MAX_POLY_VERTICES * 0.92 || budget.tris > MAX_POLY_TRIANGLES * 0.92)) {
      resolution = Math.max(8, resolution - 6);
      continue;
    }

    const cellSize = size / Math.max(grid.cols, grid.rows);
    const distance = mode === "balloon" ? chamferDistance(grid) : { distance: new Float32Array(grid.solid.length), max: 1 };
    let heights = heightsFor(grid, mode, thickness, cellSize, distance, inflate, seam, weld);
    if (smoothingSteps > 0 && mode !== "voxel" && mode !== "voxel-stack" && mode !== "contour" && mode !== "origami") {
      heights = smoothHeights(grid, heights, smoothingSteps);
    }
    let mesh =
      mode === "voxel" || mode === "voxel-stack"
        ? buildVoxel(grid, heights, cellSize)
        : mode === "contour"
          ? buildContour(grid, cellSize, thickness)
          : mode === "origami"
            ? buildOrigami(grid, heights, cellSize)
            : buildSurface(grid, heights, cellSize, mode === "bevel" ? cellSize * clampNumber(options.bevel, 0, 0.9, 0.35) : 0);
    if (decimateRatio !== null && mode !== "voxel" && mode !== "voxel-stack") {
      const reduced = decimateMesh(mesh, { ratio: decimateRatio });
      if ("error" in reduced) return { ok: false, note: `lowpoly: ${reduced.error}; raise resolution` };
      mesh = reduced.mesh;
    }
    if (palette.length) {
      const snapped = paletteMesh(mesh, palette);
      if ("error" in snapped) return { ok: false, note: snapped.error };
      mesh = snapped.mesh;
    }
    if (mesh.positions.length / 3 > MAX_POLY_VERTICES || mesh.indices.length / 3 > MAX_POLY_TRIANGLES) {
      resolution = Math.max(8, resolution - 6);
      continue;
    }
    return { ok: true, result: finish(mesh, grid, cellSize) };
  }

  return { ok: false, note: "image has too much detail for the mesh budget; lower resolution or erosion" };
}
