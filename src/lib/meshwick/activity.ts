import type { SceneDoc } from "./types";

export type ActivityStatus = "ok" | "error";

export type ActivityView = {
  id: string;
  at: number;
  tool: string;
  args: string;
  status: ActivityStatus;
  durationMs: number;
  summary: string;
  mutates: boolean;
  revBefore: number;
  revAfter: number;
  revertible: boolean;
  revertNote?: string;
};

export type ActivityEntry = ActivityView & {
  /** Bounded scene from before the call; omitted when too large or evicted. */
  before?: SceneDoc;
  snapshotChars?: number;
};

export const MAX_ACTIVITY_ENTRIES = 40;
export const MAX_ACTIVITY_SNAPSHOT_CHARS = 120_000;
export const MAX_ACTIVITY_SNAPSHOTS_CHARS = 480_000;

export function clipText(value: string, limit: number): string {
  const text = value.trim();
  return text.length > limit ? text.slice(0, Math.max(0, limit - 1)) + "…" : text;
}

/** Arguments are evidence, not a second copy of the scene. Keep only a compact preview. */
export function argsSummary(args: Record<string, unknown>): string {
  const seen = new WeakSet<object>();
  try {
    const text = JSON.stringify(args, (_key, value: unknown) => {
      if (typeof value === "string") return clipText(value, 180);
      if (Array.isArray(value) && value.length > 12) return [...value.slice(0, 12), "… " + (value.length - 12) + " more"];
      if (value && typeof value === "object") {
        if (seen.has(value)) return "[circular]";
        seen.add(value);
      }
      return value;
    });
    return clipText(text ?? "{}", 1200);
  } catch {
    return "{}";
  }
}

export function nextActivityId(entries: readonly ActivityEntry[]): string {
  const last = entries.at(-1);
  const number = last ? Number(last.id.slice(1)) : 0;
  return "a" + (Number.isFinite(number) ? number + 1 : entries.length + 1);
}

export function activityView(entries: readonly ActivityEntry[]): ActivityView[] {
  return entries.map(({ id, at, tool, args, status, durationMs, summary, mutates, revBefore, revAfter, revertible, revertNote }) => ({
    id,
    at,
    tool,
    args,
    status,
    durationMs,
    summary,
    mutates,
    revBefore,
    revAfter,
    revertible,
    ...(revertNote ? { revertNote } : {}),
  }));
}

/** Keep metadata bounded and evict old snapshots before they can dominate session memory. */
export function addActivity(entries: readonly ActivityEntry[], entry: ActivityEntry): ActivityEntry[] {
  const next = [...entries.map((item) => ({ ...item })), entry].slice(-MAX_ACTIVITY_ENTRIES);
  let total = next.reduce((sum, item) => sum + (item.snapshotChars ?? 0), 0);
  while (total > MAX_ACTIVITY_SNAPSHOTS_CHARS) {
    const oldest = next.find((item) => item.before);
    if (!oldest) break;
    total -= oldest.snapshotChars ?? 0;
    oldest.before = undefined;
    oldest.snapshotChars = undefined;
    oldest.revertible = false;
    oldest.revertNote = "Old snapshot dropped to keep activity bounded.";
  }
  return next;
}

function snapshotFor(scene: SceneDoc): Pick<ActivityEntry, "before" | "snapshotChars" | "revertible" | "revertNote"> {
  const chars = JSON.stringify(scene).length;
  if (chars > MAX_ACTIVITY_SNAPSHOT_CHARS) {
    return {
      revertible: false,
      revertNote: "Scene snapshot is " + Math.ceil(chars / 1024) + " KB; the revert limit is " + Math.ceil(MAX_ACTIVITY_SNAPSHOT_CHARS / 1024) + " KB.",
    };
  }
  return { before: scene, snapshotChars: chars, revertible: true };
}

export function createActivity(input: {
  id: string;
  tool: string;
  args: string;
  status: ActivityStatus;
  durationMs: number;
  summary: string;
  mutates: boolean;
  revBefore: number;
  revAfter: number;
  before?: SceneDoc | null;
}): ActivityEntry {
  const base: ActivityView = {
    id: input.id,
    at: Date.now(),
    tool: input.tool,
    args: input.args,
    status: input.status,
    durationMs: input.durationMs,
    summary: clipText(input.summary, 600),
    mutates: input.mutates,
    revBefore: input.revBefore,
    revAfter: input.revAfter,
    revertible: false,
  };
  if (!input.mutates || !input.before) return base;
  return { ...base, ...snapshotFor(input.before) };
}
