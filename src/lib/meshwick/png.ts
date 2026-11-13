/**
 * Minimal PNG decoder that works in the browser and in Node.
 *
 * Supports 8-bit greyscale, RGB, palette, greyscale+alpha, and RGBA images
 * without interlacing. Deflate is decoded by a small RFC 1951 inflater instead
 * of `node:zlib` or a dependency, because the Meshwick ops layer also runs in the
 * browser and the studio bundle cannot import node built-ins.
 */

export type PngImage = {
  width: number;
  height: number;
  /** Non-premultiplied RGBA, 4 bytes per pixel. */
  data: Uint8ClampedArray;
};

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function base64Bytes(input: string): Uint8Array {
  const out = new Uint8Array(Math.floor((input.length * 3) / 4));
  let written = 0;
  let acc = 0;
  let bits = 0;
  for (let i = 0; i < input.length; i += 1) {
    const value = B64.indexOf(input[i]);
    if (value < 0) continue;
    acc = (acc << 6) | value;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[written] = (acc >> bits) & 255;
      written += 1;
    }
  }
  return out.subarray(0, written);
}

type Huffman = { counts: Int32Array; symbols: Int32Array; max: number };

function buildHuffman(lengths: ArrayLike<number>, maxBits = 15): Huffman {
  const counts = new Int32Array(maxBits + 1);
  for (let i = 0; i < lengths.length; i += 1) {
    const len = lengths[i];
    if (len > 0 && len <= maxBits) counts[len] += 1;
  }
  const offsets = new Int32Array(maxBits + 1);
  for (let len = 1; len <= maxBits; len += 1) offsets[len] = offsets[len - 1] + counts[len - 1];
  const symbols = new Int32Array(lengths.length);
  for (let i = 0; i < lengths.length; i += 1) {
    const len = lengths[i];
    if (len > 0 && len <= maxBits) symbols[offsets[len]++] = i;
  }
  return { counts, symbols, max: maxBits };
}

const LENGTH_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LENGTH_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];

let fixedLit: Huffman | null = null;
let fixedDist: Huffman | null = null;

function fixedTables(): { lit: Huffman; dist: Huffman } {
  if (!fixedLit || !fixedDist) {
    const litLengths = new Uint8Array(288);
    for (let i = 0; i < 144; i += 1) litLengths[i] = 8;
    for (let i = 144; i < 256; i += 1) litLengths[i] = 9;
    for (let i = 256; i < 280; i += 1) litLengths[i] = 7;
    for (let i = 280; i < 288; i += 1) litLengths[i] = 8;
    const distLengths = new Uint8Array(30).fill(5);
    fixedLit = buildHuffman(litLengths);
    fixedDist = buildHuffman(distLengths);
  }
  return { lit: fixedLit, dist: fixedDist };
}

/** Decode a raw DEFLATE stream (the payload of a zlib stream, after the 2-byte header). */
function inflateRaw(src: Uint8Array, start: number): Uint8Array {
  let pos = start;
  let bitBuf = 0;
  let bitCount = 0;
  let out = new Uint8Array(1 << 16);
  let outLen = 0;

  const ensure = (extra: number) => {
    if (outLen + extra <= out.length) return;
    let size = out.length;
    while (size < outLen + extra) size *= 2;
    const next = new Uint8Array(size);
    next.set(out.subarray(0, outLen));
    out = next;
  };

  const readBit = (): number => {
    if (bitCount === 0) {
      bitBuf = src[pos] ?? 0;
      pos += 1;
      bitCount = 8;
    }
    const bit = bitBuf & 1;
    bitBuf >>= 1;
    bitCount -= 1;
    return bit;
  };

  const readBits = (count: number): number => {
    let value = 0;
    for (let i = 0; i < count; i += 1) value |= readBit() << i;
    return value;
  };

  const decode = (table: Huffman): number => {
    let code = 0;
    let first = 0;
    let index = 0;
    for (let len = 1; len <= table.max; len += 1) {
      code |= readBit();
      const count = table.counts[len];
      if (code - count < first) return table.symbols[index + (code - first)];
      index += count;
      first = (first + count) << 1;
      code <<= 1;
    }
    throw new Error("bad huffman code");
  };

  const push = (byte: number) => {
    ensure(1);
    out[outLen] = byte;
    outLen += 1;
  };

  let final = 0;
  while (!final) {
    final = readBit();
    const type = readBits(2);
    if (type === 0) {
      // Stored block: align to the next byte boundary.
      bitBuf = 0;
      bitCount = 0;
      const len = (src[pos] ?? 0) | ((src[pos + 1] ?? 0) << 8);
      pos += 4;
      ensure(len);
      out.set(src.subarray(pos, pos + len), outLen);
      outLen += len;
      pos += len;
      continue;
    }
    let lit: Huffman;
    let dist: Huffman;
    if (type === 1) {
      const tables = fixedTables();
      lit = tables.lit;
      dist = tables.dist;
    } else if (type === 2) {
      const hlit = readBits(5) + 257;
      const hdist = readBits(5) + 1;
      const hclen = readBits(4) + 4;
      const order = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
      const codeLengths = new Uint8Array(19);
      for (let i = 0; i < hclen; i += 1) codeLengths[order[i]] = readBits(3);
      const codeTable = buildHuffman(codeLengths, 7);
      const lengths = new Uint8Array(hlit + hdist);
      let at = 0;
      while (at < lengths.length) {
        const symbol = decode(codeTable);
        if (symbol < 16) {
          lengths[at] = symbol;
          at += 1;
        } else if (symbol === 16) {
          if (at === 0) throw new Error("bad repeat");
          const prev = lengths[at - 1];
          const repeat = 3 + readBits(2);
          for (let i = 0; i < repeat; i += 1) lengths[at++] = prev;
        } else if (symbol === 17) {
          const repeat = 3 + readBits(3);
          at += repeat;
        } else {
          const repeat = 11 + readBits(7);
          at += repeat;
        }
      }
      lit = buildHuffman(lengths.subarray(0, hlit));
      dist = buildHuffman(lengths.subarray(hlit));
    } else {
      throw new Error("bad block type");
    }

    for (;;) {
      const symbol = decode(lit);
      if (symbol < 256) {
        push(symbol);
        continue;
      }
      if (symbol === 256) break;
      const lenIndex = symbol - 257;
      if (lenIndex >= LENGTH_BASE.length) throw new Error("bad length");
      const length = LENGTH_BASE[lenIndex] + readBits(LENGTH_EXTRA[lenIndex]);
      const distSymbol = decode(dist);
      if (distSymbol >= DIST_BASE.length) throw new Error("bad distance");
      const distance = DIST_BASE[distSymbol] + readBits(DIST_EXTRA[distSymbol]);
      if (distance > outLen) throw new Error("distance past start");
      ensure(length);
      for (let i = 0; i < length; i += 1) {
        out[outLen] = out[outLen - distance];
        outLen += 1;
      }
    }
  }

  return out.subarray(0, outLen);
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

/** Decode a PNG data URL (or bare base64) into RGBA pixels. */
export function decodePngData(input: string): PngImage {
  const comma = input.indexOf(",");
  const base64 = input.startsWith("data:") && comma >= 0 ? input.slice(comma + 1) : input;
  const bytes = base64Bytes(base64.replace(/\s+/g, ""));
  const signature = [137, 80, 78, 71, 13, 10, 26, 10];
  for (let i = 0; i < signature.length; i += 1) {
    if (bytes[i] !== signature[i]) throw new Error("not a PNG");
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let pos = 8;
  let width = 0;
  let height = 0;
  let depth = 0;
  let colorType = 0;
  let interlace = 0;
  let palette: Uint8Array | null = null;
  let paletteAlpha: Uint8Array | null = null;
  const idat: Uint8Array[] = [];

  while (pos + 8 <= bytes.length) {
    const length = view.getUint32(pos);
    const type = String.fromCharCode(bytes[pos + 4], bytes[pos + 5], bytes[pos + 6], bytes[pos + 7]);
    const dataStart = pos + 8;
    if (dataStart + length > bytes.length) break;
    const chunk = bytes.subarray(dataStart, dataStart + length);
    if (type === "IHDR") {
      width = view.getUint32(dataStart);
      height = view.getUint32(dataStart + 4);
      depth = chunk[8];
      colorType = chunk[9];
      interlace = chunk[12];
    } else if (type === "PLTE") {
      palette = chunk;
    } else if (type === "tRNS") {
      paletteAlpha = chunk;
    } else if (type === "IDAT") {
      idat.push(chunk);
    } else if (type === "IEND") {
      break;
    }
    pos = dataStart + length + 4;
  }

  if (!width || !height) throw new Error("PNG has no size");
  if (depth !== 8) throw new Error("only 8-bit PNGs are supported");
  if (interlace !== 0) throw new Error("interlaced PNGs are not supported");
  const channels = colorType === 2 ? 3 : colorType === 6 ? 4 : colorType === 4 ? 2 : colorType === 0 ? 1 : colorType === 3 ? 1 : 0;
  if (!channels) throw new Error("unsupported PNG colour type");

  let total = 0;
  for (const chunk of idat) total += chunk.length;
  const zlib = new Uint8Array(total);
  let offset = 0;
  for (const chunk of idat) {
    zlib.set(chunk, offset);
    offset += chunk.length;
  }
  if (zlib.length < 2) throw new Error("PNG has no image data");
  const raw = inflateRaw(zlib, 2);

  const stride = width * channels;
  if (raw.length < (stride + 1) * height) throw new Error("PNG image data is short");
  const pixels = new Uint8Array(stride * height);
  let src = 0;
  for (let y = 0; y < height; y += 1) {
    const filter = raw[src];
    src += 1;
    const row = y * stride;
    const prev = (y - 1) * stride;
    for (let x = 0; x < stride; x += 1) {
      const value = raw[src + x];
      const left = x >= channels ? pixels[row + x - channels] : 0;
      const up = y > 0 ? pixels[prev + x] : 0;
      const upLeft = y > 0 && x >= channels ? pixels[prev + x - channels] : 0;
      let decoded = value;
      if (filter === 1) decoded = value + left;
      else if (filter === 2) decoded = value + up;
      else if (filter === 3) decoded = value + ((left + up) >> 1);
      else if (filter === 4) decoded = value + paeth(left, up, upLeft);
      pixels[row + x] = decoded & 255;
    }
    src += stride;
  }

  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    const o = i * 4;
    if (colorType === 6) {
      rgba[o] = pixels[o];
      rgba[o + 1] = pixels[o + 1];
      rgba[o + 2] = pixels[o + 2];
      rgba[o + 3] = pixels[o + 3];
    } else if (colorType === 2) {
      const s = i * 3;
      rgba[o] = pixels[s];
      rgba[o + 1] = pixels[s + 1];
      rgba[o + 2] = pixels[s + 2];
      rgba[o + 3] = 255;
    } else if (colorType === 4) {
      const s = i * 2;
      rgba[o] = pixels[s];
      rgba[o + 1] = pixels[s];
      rgba[o + 2] = pixels[s];
      rgba[o + 3] = pixels[s + 1];
    } else if (colorType === 0) {
      rgba[o] = pixels[i];
      rgba[o + 1] = pixels[i];
      rgba[o + 2] = pixels[i];
      rgba[o + 3] = 255;
    } else {
      const index = pixels[i];
      if (!palette) throw new Error("palette PNG has no PLTE chunk");
      rgba[o] = palette[index * 3] ?? 0;
      rgba[o + 1] = palette[index * 3 + 1] ?? 0;
      rgba[o + 2] = palette[index * 3 + 2] ?? 0;
      rgba[o + 3] = paletteAlpha && index < paletteAlpha.length ? paletteAlpha[index] : 255;
    }
  }

  return { width, height, data: rgba };
}
