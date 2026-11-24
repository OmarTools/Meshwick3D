import { ASSET_THUMBNAIL_MAX } from "@/lib/meshwick/assets";

let sessionId = "meshwick_local";
let inflight = false;
let queued: HTMLCanvasElement | null = null;
let listener: ((url: string) => void) | null = null;
let viewport: HTMLCanvasElement | null = null;

export function setCaptureSession(id: string) {
  sessionId = id;
}

/** Track the live WebGL canvas so panels can grab a prefab thumbnail on demand. */
export function registerViewport(canvas: HTMLCanvasElement | null) {
  viewport = canvas;
}

export function viewportCanvas(): HTMLCanvasElement | null {
  return viewport;
}

/** Downscale the viewport into a small JPEG data URL, or empty when it will not fit. */
export function grabThumbnail(source: HTMLCanvasElement | null): string {
  if (!source || source.width < 2 || source.height < 2) return "";
  const width = 160;
  const height = Math.max(2, Math.round((source.height / source.width) * width));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return "";
  ctx.drawImage(source, 0, 0, width, height);
  const url = canvas.toDataURL("image/jpeg", 0.58);
  return url.length <= ASSET_THUMBNAIL_MAX ? url : "";
}

export function watchShots(fn: (url: string) => void) {
  listener = fn;
  return () => {
    if (listener === fn) listener = null;
  };
}

export function grabJpeg(source: HTMLCanvasElement): { data: string; width: number; height: number } | null {
  if (source.width < 2 || source.height < 2) return null;
  const scale = Math.min(1, 768 / source.width);
  const w = Math.max(2, Math.round(source.width * scale));
  const h = Math.max(2, Math.round(source.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.drawImage(source, 0, 0, w, h);
  const url = canvas.toDataURL("image/jpeg", 0.64);
  const data = url.split(",")[1] ?? "";
  if (data.length < 80 || data.length > 330_000) return null;
  return { data, width: w, height: h };
}

export async function publishFrame(source: HTMLCanvasElement) {
  if (inflight) {
    queued = source;
    return;
  }
  const shot = grabJpeg(source);
  if (!shot) return;
  inflight = true;
  try {
    listener?.(`data:image/jpeg;base64,${shot.data}`);
    await fetch("/api/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json", "mcp-session-id": sessionId },
      body: JSON.stringify({
        jsonrpc: "2.0",
        method: "notifications/meshwick_frame",
        params: { image: shot.data, width: shot.width, height: shot.height },
      }),
    });
  } catch {
    /* the next camera move tries again */
  } finally {
    inflight = false;
    const again = queued;
    queued = null;
    if (again) void publishFrame(again);
  }
}
