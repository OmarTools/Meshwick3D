/**
 * Turn a PNG silhouette into a Meshwick poly mesh.
 *
 * The image plane is XZ and the extrusion runs up the Y axis, so the result
 * seats on the ground like every other Meshwick node. Colours are sampled per cell
 * and written as vertex colours, which keeps the model paintable and exports as
 * glTF COLOR_0.
 */

import { MAX_POLY_TRIANGLES, MAX_POLY_VERTICES, type PolyMesh } from "./lowpoly";
import { decodePngData } from "./png";

export const IMAGE_MODES = ["relief", "flat", "balloon", "voxel", "voxel-stack", "origami"] as const;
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
): Float32Array {
  const { solid, lum } = grid;
  const heights = new Float32Array(solid.length);
  const layerTarget = Math.min(12, Math.max(1, Math.round(thickness / Math.max(cellSize * 0.75, 1e-3))));
  for (let i = 0; i < solid.length; i += 1) {
    if (!solid[i]) continue;
    if (mode === "flat" || mode === "voxel") {
      heights[i] = thickness;
    } else if (mode === "relief") {
      heights[i] = thickness * (0.12 + 0.88 * lum[i]);
    } else if (mode === "balloon") {
      const normalized = Math.min(1, distance.distance[i] / distance.max);
      heights[i] = thickness * (0.05 + 0.95 * Math.pow(normalized, 1.25));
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

function buildSurface(grid: Grid, heights: Float32Array, cellSize: number): PolyMesh {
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
    const y = front ? sumH[corner] / n : 0;
    const index = positions.length / 3;
    positions.push(x, y, z);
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

function buildVoxel(grid: Grid, heights: Float32Array, cellSize: number): PolyMesh {
  const { cols, rows, solid, r, g, b } = grid;
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  const vert = (x: number, y: number, z: number, cell: number) => {
    const index = positions.length / 3;
    positions.push(x, y, z);
    colors.push(r[cell], g[cell], b[cell]);
    return index;
  };

  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const cell = row * cols + col;
      if (!solid[cell]) continue;
      const x0 = -((cols * cellSize) / 2) + col * cellSize;
      const x1 = x0 + cellSize;
      const z0 = -((rows * cellSize) / 2) + row * cellSize;
      const z1 = z0 + cellSize;
      const y1 = heights[cell];

      // Top and bottom of the cell block.
      const a = vert(x0, y1, z0, cell);
      const bIdx = vert(x1, y1, z0, cell);
      const c = vert(x1, y1, z1, cell);
      const d = vert(x0, y1, z1, cell);
      indices.push(a, d, c, a, c, bIdx);
      const ba = vert(x0, 0, z0, cell);
      const bb = vert(x1, 0, z0, cell);
      const bc = vert(x1, 0, z1, cell);
      const bd = vert(x0, 0, z1, cell);
      indices.push(ba, bb, bc, ba, bc, bd);

      const sides = (dir: 1 | 2 | 3 | 4, neighbour: number, missing: boolean) => {
        if (!missing && heights[neighbour] >= y1) return;
        const bottom = missing ? 0 : heights[neighbour];
        const p0 = dir === 1 ? [x0, bottom, z0] : dir === 2 ? [x1, bottom, z0] : dir === 3 ? [x0, bottom, z0] : [x0, bottom, z1];
        const p1 = dir === 1 ? [x0, bottom, z1] : dir === 2 ? [x1, y1, z0] : dir === 3 ? [x0, y1, z0] : [x1, bottom, z1];
        const p2 = dir === 1 ? [x0, y1, z1] : dir === 2 ? [x1, y1, z1] : dir === 3 ? [x1, y1, z0] : [x1, y1, z1];
        const p3 = dir === 1 ? [x0, y1, z0] : dir === 2 ? [x1, bottom, z1] : dir === 3 ? [x1, bottom, z0] : [x0, y1, z1];
        const v0 = vert(p0[0], p0[1], p0[2], cell);
        const v1 = vert(p1[0], p1[1], p1[2], cell);
        const v2 = vert(p2[0], p2[1], p2[2], cell);
        const v3 = vert(p3[0], p3[1], p3[2], cell);
        indices.push(v0, v1, v2, v0, v2, v3);
      };

      const left = col === 0 || !solid[cell - 1];
      const right = col === cols - 1 || !solid[cell + 1];
      const front = row === 0 || !solid[cell - cols];
      const back = row === rows - 1 || !solid[cell + cols];
      sides(1, cell - 1, left);
      sides(2, cell + 1, right);
      sides(3, cell - cols, front);
      sides(4, cell + cols, back);
    }
  }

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

    const budget = estimate(grid, mode);
    if (budget.verts > MAX_POLY_VERTICES * 0.92 || budget.tris > MAX_POLY_TRIANGLES * 0.92) {
      resolution = Math.max(8, resolution - 6);
      continue;
    }

    const cellSize = size / Math.max(grid.cols, grid.rows);
    const distance = mode === "balloon" ? chamferDistance(grid) : { distance: new Float32Array(grid.solid.length), max: 1 };
    const heights = heightsFor(grid, mode, thickness, cellSize, distance);
    const mesh =
      mode === "voxel" || mode === "voxel-stack"
        ? buildVoxel(grid, heights, cellSize)
        : mode === "origami"
          ? buildOrigami(grid, heights, cellSize)
          : buildSurface(grid, heights, cellSize);
    if (mesh.positions.length / 3 > MAX_POLY_VERTICES || mesh.indices.length / 3 > MAX_POLY_TRIANGLES) {
      resolution = Math.max(8, resolution - 6);
      continue;
    }
    return { ok: true, result: finish(mesh, grid, cellSize) };
  }

  return { ok: false, note: "image has too much detail for the mesh budget; lower resolution or erosion" };
}
