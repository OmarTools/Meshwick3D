/**
 * Session traces: the replayable form of the tool calls an agent made.
 *
 * A trace is JSON Lines, one record per call, holding the tool name and the exact
 * arguments in order. Replaying the records against a fresh session reproduces the
 * scene, so an agent bug report becomes a fixture instead of a description.
 *
 * Two things are deliberately absent. The `scene` argument is dropped, because the
 * state travels forward from response to response during replay; and the session id
 * is replaced by a hash, because a session id is a capability — anyone holding it
 * can edit that live scene — and traces get committed to bug reports.
 */

export const TRACE_VERSION = 1;
export const TRACE_SUFFIX = ".jsonl";

/** A call bigger than this is almost always embedded geometry or textures, which do not belong in a trace. */
export const MAX_TRACE_ARG_CHARS = 200_000;

export type TraceStatus = "ok" | "error";

export type TraceRecord = {
  v: typeof TRACE_VERSION;
  at: string;
  session: string;
  tool: string;
  status: TraceStatus;
  durationMs: number;
  summary: string;
  arguments: Record<string, unknown>;
};

export type TraceStep = { tool: string; arguments: Record<string, unknown> };

export type TraceSummary = {
  calls: number;
  errors: number;
  tools: string[];
  from: string;
  to: string;
};

export type TraceInput = {
  session: string;
  tool: string;
  status: TraceStatus;
  durationMs: number;
  summary: string;
  args: Record<string, unknown>;
  at?: Date;
};

function withoutScene(args: Record<string, unknown>): Record<string, unknown> {
  if (!("scene" in args)) return args;
  const rest = { ...args };
  delete rest.scene;
  return rest;
}

/** One record for one call, or null when the arguments are too large to be useful. */
export function traceRecord(input: TraceInput): TraceRecord | null {
  const args = withoutScene(input.args);
  let encoded: string;
  try {
    encoded = JSON.stringify(args);
  } catch {
    return null; // Circular or otherwise unserialisable arguments.
  }
  if (encoded.length > MAX_TRACE_ARG_CHARS) return null;
  return {
    v: TRACE_VERSION,
    at: (input.at ?? new Date()).toISOString(),
    session: input.session,
    tool: input.tool,
    status: input.status,
    durationMs: Math.max(0, Math.round(input.durationMs)),
    summary: input.summary.slice(0, 600),
    arguments: JSON.parse(encoded) as Record<string, unknown>,
  };
}

export function traceLine(record: TraceRecord): string {
  return JSON.stringify(record) + "\n";
}

/** Parse a trace file, counting lines that were not records rather than failing the whole file. */
export function parseTrace(text: string): { records: TraceRecord[]; skipped: number } {
  const records: TraceRecord[] = [];
  let skipped = 0;
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const parsed = JSON.parse(trimmed) as Partial<TraceRecord>;
      if (
        parsed?.v !== TRACE_VERSION ||
        typeof parsed.tool !== "string" ||
        !parsed.arguments ||
        typeof parsed.arguments !== "object" ||
        Array.isArray(parsed.arguments)
      ) {
        skipped += 1;
        continue;
      }
      records.push({
        v: TRACE_VERSION,
        at: typeof parsed.at === "string" ? parsed.at : "",
        session: typeof parsed.session === "string" ? parsed.session : "",
        tool: parsed.tool,
        status: parsed.status === "error" ? "error" : "ok",
        durationMs: typeof parsed.durationMs === "number" ? parsed.durationMs : 0,
        summary: typeof parsed.summary === "string" ? parsed.summary : "",
        arguments: { ...(parsed.arguments as Record<string, unknown>) },
      });
    } catch {
      skipped += 1;
    }
  }
  return { records, skipped };
}

/** Calls in order, ready to replay. Failed calls stay: reproducing the failure is the point. */
export function replaySteps(records: readonly TraceRecord[]): TraceStep[] {
  return records.map((record) => ({
    tool: record.tool,
    arguments: withoutScene(record.arguments),
  }));
}

/** The `tools/call` params for one step, carrying the scene forward so replay needs no session. */
export function buildReplayCall(step: TraceStep, scene: unknown): Record<string, unknown> {
  const args = { ...step.arguments };
  if (scene && typeof scene === "object") args.scene = scene;
  return { name: step.tool, arguments: args };
}

export function summarizeTrace(records: readonly TraceRecord[]): TraceSummary {
  const tools: string[] = [];
  let errors = 0;
  for (const record of records) {
    if (record.status === "error") errors += 1;
    if (!tools.includes(record.tool)) tools.push(record.tool);
  }
  return {
    calls: records.length,
    errors,
    tools,
    from: records[0]?.at ?? "",
    to: records.at(-1)?.at ?? "",
  };
}
