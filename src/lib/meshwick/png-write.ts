/**
 * Dependency-free PNG writer used by server-side bakers (impostors and the
 * texture lab). Deflate is written as stored blocks, so there is no zlib or
 * canvas dependency and the same code runs in the browser and in Node.
 */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array, start: number, end: number): number {
  let crc = 0xffffffff;
  for (let i = start; i < end; i += 1) crc = CRC_TABLE[(crc ^ bytes[i]) & 255] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function adler32(bytes: Uint8Array): number {
  let a = 1;
  let b = 0;
  for (let i = 0; i < bytes.length; i += 1) {
    a = (a + bytes[i]) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(12 + data.length);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i += 1) chunk[4 + i] = type.charCodeAt(i);
  chunk.set(data, 8);
  view.setUint32(8 + data.length, crc32(chunk, 4, 8 + data.length));
  return chunk;
}

function zlibStored(raw: Uint8Array): Uint8Array {
  const blocks = Math.ceil(raw.length / 65535) || 1;
  const output = new Uint8Array(2 + blocks * 5 + raw.length + 4);
  output[0] = 0x78;
  output[1] = 0x01;
  let offset = 2;
  for (let i = 0; i < blocks; i += 1) {
    const start = i * 65535;
    const length = Math.min(65535, raw.length - start);
    const final = i === blocks - 1;
    output[offset] = final ? 1 : 0;
    output[offset + 1] = length & 255;
    output[offset + 2] = (length >>> 8) & 255;
    output[offset + 3] = ~length & 255;
    output[offset + 4] = (~length >>> 8) & 255;
    output.set(raw.subarray(start, start + length), offset + 5);
    offset += 5 + length;
  }
  const checksum = adler32(raw);
  output[offset] = (checksum >>> 24) & 255;
  output[offset + 1] = (checksum >>> 16) & 255;
  output[offset + 2] = (checksum >>> 8) & 255;
  output[offset + 3] = checksum & 255;
  return output;
}

/** Encode non-premultiplied RGBA pixels as an 8-bit RGB+A PNG. */
export function encodePng(width: number, height: number, rgba: Uint8ClampedArray): Uint8Array {
  const stride = width * 4;
  const raw = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0;
    raw.set(rgba.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  }
  const header = new Uint8Array(13);
  const headerView = new DataView(header.buffer);
  headerView.setUint32(0, width);
  headerView.setUint32(4, height);
  header[8] = 8;
  header[9] = 6;
  const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const chunks = [pngChunk("IHDR", header), pngChunk("IDAT", zlibStored(raw)), pngChunk("IEND", new Uint8Array(0))];
  const total = signature.length + chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const png = new Uint8Array(total);
  png.set(signature, 0);
  let offset = signature.length;
  for (const chunk of chunks) {
    png.set(chunk, offset);
    offset += chunk.length;
  }
  return png;
}

const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

export function toBase64(bytes: Uint8Array): string {
  let result = "";
  let buffer = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = bytes[i + 1] ?? 0;
    const c = bytes[i + 2] ?? 0;
    const value = (a << 16) | (b << 8) | c;
    buffer +=
      BASE64[(value >> 18) & 63] +
      BASE64[(value >> 12) & 63] +
      (i + 1 < bytes.length ? BASE64[(value >> 6) & 63] : "=") +
      (i + 2 < bytes.length ? BASE64[value & 63] : "=");
    if (buffer.length >= 8192) {
      result += buffer;
      buffer = "";
    }
  }
  return result + buffer;
}

export function pngDataUrl(width: number, height: number, rgba: Uint8ClampedArray): { image: string; bytes: number } {
  const png = encodePng(width, height, rgba);
  return { image: `data:image/png;base64,${toBase64(png)}`, bytes: png.length };
}
