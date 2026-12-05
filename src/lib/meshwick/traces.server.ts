/**
 * Trace storage under `<data dir>/traces/`.
 *
 * Recording is best effort by design: a trace is diagnostic, so a read-only or
 * serverless filesystem must not turn an agent's tool call into an error. Every
 * write is guarded, and `MESHWICK_TRACES=0` turns the whole thing off.
 *
 * Files are named `<hash of session>-<date>.jsonl`. The hash keeps a capability
 * out of a filename that is likely to be committed or pasted into a report.
 */

import { createHash } from "node:crypto";
import { appendFile, mkdir, readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import {
  parseTrace,
  traceLine,
  traceRecord,
  TRACE_SUFFIX,
  type TraceRecord,
  type TraceStatus,
} from "./trace";

/** Per file. A trace beyond this is already unreadable as a review artefact. */
export const MAX_TRACE_BYTES = 4 * 1024 * 1024;

const SESSION_ID = /^[a-zA-Z0-9_-]{8,64}$/;

function dataDir(): string {
  return (
    process.env.MESHWICK_DATA_DIR?.trim() ||
    process.env.KILN_DATA_DIR?.trim() ||
    join(process.cwd(), ".meshwick")
  );
}

export function tracesDir(): string {
  return join(dataDir(), "traces");
}

function tracingEnabled(): boolean {
  const value = process.env.MESHWICK_TRACES?.trim().toLowerCase();
  return !(value === "0" || value === "off" || value === "false" || value === "no");
}

/** A session id is a capability, so the filename carries a hash instead. */
export function traceSessionKey(sessionId: string | null): string {
  if (!sessionId || !SESSION_ID.test(sessionId)) return "stateless";
  return createHash("sha256").update(sessionId).digest("hex").slice(0, 12);
}

function fileName(sessionId: string | null, at: Date): string {
  return `${traceSessionKey(sessionId)}-${at.toISOString().slice(0, 10)}${TRACE_SUFFIX}`;
}

async function sizeOf(file: string): Promise<number | null> {
  try {
    return (await stat(file)).size;
  } catch {
    return null;
  }
}

export type RecordInput = {
  sessionId: string | null;
  tool: string;
  args: Record<string, unknown>;
  status: TraceStatus;
  durationMs: number;
  summary: string;
};

/** Append one call to today's trace for this session. Returns the file, or null when nothing was written. */
export async function recordTraceCall(input: RecordInput): Promise<string | null> {
  if (!tracingEnabled()) return null;
  try {
    const at = new Date();
    const record = traceRecord({
      session: traceSessionKey(input.sessionId),
      tool: input.tool,
      status: input.status,
      durationMs: input.durationMs,
      summary: input.summary,
      args: input.args,
      at,
    });
    if (!record) return null;
    const dir = tracesDir();
    await mkdir(dir, { recursive: true });
    const file = join(dir, fileName(input.sessionId, at));
    const size = await sizeOf(file);
    if (size !== null && size >= MAX_TRACE_BYTES) return file;
    await appendFile(file, traceLine(record), "utf8");
    return file;
  } catch {
    return null;
  }
}

export type TraceFile = { file: string; bytes: number; modifiedAt: string };

/** Trace files, newest first. */
export async function listTraces(): Promise<TraceFile[]> {
  try {
    const dir = tracesDir();
    const names = (await readdir(dir)).filter((name) => name.endsWith(TRACE_SUFFIX));
    const files: TraceFile[] = [];
    for (const name of names) {
      const info = await stat(join(dir, name)).catch(() => null);
      if (!info) continue;
      files.push({ file: name, bytes: info.size, modifiedAt: info.mtime.toISOString() });
    }
    return files.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
  } catch {
    return [];
  }
}

/** A trace by file name. Rejects anything that is not a trace file in the trace directory. */
export async function readTrace(file: string): Promise<{ file: string; records: TraceRecord[]; skipped: number } | null> {
  if (!/^[a-zA-Z0-9_.-]+\.jsonl$/.test(file) || file.includes("..")) return null;
  try {
    const text = await readFile(join(tracesDir(), file), "utf8");
    return { file, ...parseTrace(text) };
  } catch {
    return null;
  }
}
