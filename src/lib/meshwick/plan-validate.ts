/**
 * Transport-level checking for Forge plans, and the one repair round that makes
 * a rejected plan recoverable.
 *
 * `normalizeModelPlan` already drops calls it cannot shape into a tool call, so
 * by the time a plan reaches here every operation is structurally sound. What it
 * cannot know is whether the tool exists and whether the arguments are the ones
 * that tool requires, which is exactly what a model gets wrong: a plausible tool
 * name that was never registered, `kit` missing on `meshwick_add_kit`, or a value
 * outside a tool's enum. Those are collected as sentences a model can act on.
 *
 * The loop is pure — the caller supplies the model call — so the retry behaviour
 * is testable without a key or a network.
 */

import { TOOLS } from "./catalog";
import type { LocalPlan } from "./planner";
import type { ToolCall } from "./types";

type PropertySchema = { enum?: unknown[] };
type ToolSchema = { properties?: Record<string, PropertySchema>; required?: unknown };

const SCHEMAS = new Map<string, ToolSchema>(
  TOOLS.map((tool) => [tool.name, tool.inputSchema as ToolSchema]),
);

/** How many enum options to quote before the list becomes noise. */
const ENUM_PREVIEW = 12;

/** How many problems to send back, so a repair prompt stays small. */
const ISSUE_PREVIEW = 8;

function requiredArgs(schema: ToolSchema): string[] {
  return Array.isArray(schema.required)
    ? schema.required.filter((name): name is string => typeof name === "string")
    : [];
}

function isBlank(value: unknown): boolean {
  return value === undefined || value === null || (typeof value === "string" && !value.trim());
}

/**
 * Every problem that should stop a plan before a tool runs, as plain sentences.
 * An empty array means the plan is safe to dispatch.
 */
export function planIssues(operations: readonly ToolCall[]): string[] {
  const issues: string[] = [];
  operations.forEach((operation, index) => {
    const where = `operation ${index + 1}`;
    const schema = SCHEMAS.get(operation.tool);
    if (!schema) {
      issues.push(`${where}: unknown tool "${operation.tool}"`);
      return;
    }
    const args = operation.arguments ?? {};
    for (const name of requiredArgs(schema)) {
      if (isBlank(args[name])) {
        issues.push(`${where} (${operation.tool}): missing required argument "${name}"`);
      }
    }
    for (const [name, property] of Object.entries(schema.properties ?? {})) {
      const options = property?.enum;
      const value = args[name];
      if (!Array.isArray(options) || value === undefined) continue;
      if (typeof value !== "string" && typeof value !== "number") continue;
      if (options.includes(value)) continue;
      const listed = options.slice(0, ENUM_PREVIEW).join(", ");
      const more = options.length > ENUM_PREVIEW ? ", …" : "";
      issues.push(
        `${where} (${operation.tool}): "${name}" is ${JSON.stringify(value)}; use one of ${listed}${more}`,
      );
    }
  });
  return issues;
}

/** The message a model can act on: what was wrong, and what to send instead. */
export function repairPrompt(issues: readonly string[], error = ""): string {
  const listed = issues.slice(0, ISSUE_PREVIEW).map((issue) => `- ${issue}`).join("\n");
  const why = error ? `The previous answer could not be used: ${error}` : "";
  const parts = ["Your previous plan was rejected before it reached the scene."];
  if (why) parts.push(why);
  if (listed) parts.push(`Problems:\n${listed}`);
  parts.push(
    "Send one corrected build_scene call for the same brief. Use only registered tools, pass every required argument, and change nothing else.",
  );
  return parts.join("\n\n");
}

export type PlanAttempt =
  | { ok: true; plan: LocalPlan }
  | { ok: false; error: string; issues?: string[] };

export type PlanOutcome =
  | { ok: true; plan: LocalPlan; attempts: number; repaired: boolean; issues: string[] }
  | { ok: false; error: string; attempts: number; issues: string[] };

/**
 * Run `attempt`, and if the plan is rejected or unusable, run it once more with
 * the complaints attached. `maxAttempts` counts the first call, so the default
 * is one retry.
 */
export async function planWithRepair(
  attempt: (repair: string | null) => Promise<PlanAttempt>,
  maxAttempts = 2,
): Promise<PlanOutcome> {
  let issues: string[] = [];
  let error = "The plan did not validate";
  const attemptsAllowed = Math.max(1, maxAttempts);
  for (let index = 0; index < attemptsAllowed; index += 1) {
    const result = await attempt(index === 0 ? null : repairPrompt(issues, error));
    if (result.ok) {
      const found = planIssues(result.plan.operations);
      if (found.length === 0) {
        return { ok: true, plan: result.plan, attempts: index + 1, repaired: index > 0, issues };
      }
      issues = found;
      error = "";
      continue;
    }
    if (result.issues?.length) issues = result.issues;
    error = result.error;
  }
  return {
    ok: false,
    error: error || issues[0] || "The plan did not validate",
    attempts: attemptsAllowed,
    issues,
  };
}
