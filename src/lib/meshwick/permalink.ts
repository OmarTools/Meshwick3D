/**
 * Scene permalinks: a whole scene in the URL hash, so a scene can be shared
 * without an account, a database or a backend.
 *
 * The scene is JSON, deflated with the platform's own `CompressionStream`, and
 * written as base64url after `#scene=`. A `z` prefix marks a deflated payload and
 * `u` an uncompressed base64 fallback for hosts without compression support, so a
 * link made anywhere opens anywhere.
 *
 * The cap is deliberate. A scene with embedded GLB or texture data URLs is tens
 * of megabytes, and a link that long does not survive chat clients and mail; those
 * scenes belong in a project store or a scene JSON export, and the encoder says so
 * instead of producing a URL nobody can paste.
 */

import { sanitizeScene, type SceneDoc } from "./types";

export const PERMALINK_PREFIX = "#scene=";
export const MAX_PERMALINK_CHARS = 120_000;

export type EncodeResult = { ok: true; hash: string } | { ok: false; error: string };
export type DecodeResult = { ok: true; scene: SceneDoc } | { ok: false; error: string };

type StreamCtor = new (format: string) => {
  readable: ReadableStream<Uint8Array>;
  writable: WritableStream<Uint8Array>;
};

function compression(): StreamCtor | undefined {
  return (globalThis as unknown as { CompressionStream?: StreamCtor }).CompressionStream;
}

function decompression(): StreamCtor | undefined {
  return (globalThis as unknown as { DecompressionStream?: StreamCtor }).DecompressionStream;
}

/** Chunked so a large scene cannot blow the argument limit of `String.fromCharCode`. */
function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(text: string): Uint8Array {
  const padded = text.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(padded + "=".repeat((4 - (padded.length % 4)) % 4));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

async function deflate(bytes: Uint8Array): Promise<Uint8Array | null> {
  const Ctor = compression();
  if (!Ctor) return null;
  try {
    const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new Ctor("deflate-raw"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch {
    return null; // A browser that has the constructor but not this format.
  }
}

async function inflate(bytes: Uint8Array): Promise<Uint8Array> {
  const Ctor = decompression();
  if (!Ctor) throw new Error("no decompression support");
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new Ctor("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** `#scene=…` for the given scene, or an explanation of why it does not fit. */
export async function encodeScenePermalink(scene: SceneDoc): Promise<EncodeResult> {
  let bytes: Uint8Array;
  try {
    bytes = new TextEncoder().encode(JSON.stringify(scene));
  } catch {
    return { ok: false, error: "The scene could not be serialised, so there is no link to make." };
  }
  const packed = await deflate(bytes);
  const hash = PERMALINK_PREFIX + (packed ? `z${toBase64Url(packed)}` : `u${toBase64Url(bytes)}`);
  if (hash.length > MAX_PERMALINK_CHARS) {
    const kb = Math.ceil(hash.length / 1024);
    return {
      ok: false,
      error: `This scene needs about ${kb} KB of link, over the ${MAX_PERMALINK_CHARS / 1024} KB cap. Embedded models and textures dominate; save a project or export scene JSON for this one.`,
    };
  }
  return { ok: true, hash };
}

/** The scene in a `#scene=…` hash, sanitised like any other incoming scene. */
export async function decodeScenePermalink(hash: string): Promise<DecodeResult> {
  const raw = hash.startsWith(PERMALINK_PREFIX) ? hash.slice(PERMALINK_PREFIX.length) : hash;
  if (!raw) return { ok: false, error: "the link carries no scene" };
  if (raw.length > MAX_PERMALINK_CHARS) return { ok: false, error: "the link is longer than the limit" };
  const marker = raw[0];
  if (marker !== "z" && marker !== "u") return { ok: false, error: "the link is not a Meshwick scene link" };
  try {
    const bytes = fromBase64Url(raw.slice(1));
    const json = new TextDecoder().decode(marker === "z" ? await inflate(bytes) : bytes);
    const scene = sanitizeScene(JSON.parse(json));
    if (!scene.nodes.length && !scene.lights.length) return { ok: false, error: "the link contains an empty scene" };
    return { ok: true, scene };
  } catch {
    return { ok: false, error: "the link is damaged or was truncated when it was copied" };
  }
}
