import { createServerFn } from "@tanstack/react-start";
import { EXTRUDES, KITS, LATHES, PRIMITIVES, RECIPES, TEXTURES, type EnvironmentId } from "./types";
import { LOWPOLY } from "./lowpoly";
import { SHADERS } from "./shaders";
import { normalizeModelPlan } from "./planner";
import { AI_ENV_HINT, requestToolCall, resolveAiConfig } from "./ai";
import { planWithRepair, type PlanAttempt } from "./plan-validate";

export type PlanResponse =
  | {
      ok: true;
      title: string;
      environment?: EnvironmentId;
      operationsJson: string;
      /** Which model answered, e.g. "claude-sonnet-4-5". */
      model: string;
      /** 1 when the first plan validated, 2 when a repair round was needed. */
      attempts: number;
      repaired: boolean;
    }
  | { ok: false; error: string };

const SYSTEM = `You block out 3D props for Meshwick, a browser asset studio. Call build_scene once.
Rules:
- Y is up, meters, position is the base of the object on the ground (y=0).
- Stay inside x/z -6..6. Use yaw in rotation[1] degrees. Avoid tipping objects over.
- Prefer kits (${KITS.join(", ")}) and recipes (${RECIPES.join(", ")}) over loose boxes.
- Primitives: ${PRIMITIVES.join(", ")}. Lathes: ${LATHES.join(", ")}. Extrudes: ${EXTRUDES.join(", ")}.
- Lowpoly (flat-shaded, meshwick_add_lowpoly): ${LOWPOLY.join(", ")}. Use these when the brief says lowpoly, faceted, or a game-ready mesh. Custom meshes use vertices + faces, not a preset.
- Textures: ${TEXTURES.join(", ")}. Colors are #rrggbb.
- Game shaders via meshwick_set_shader: ${SHADERS.map((shader) => shader.id).filter((id) => id !== "lit").join(", ")}. Use lit only to restore PBR. Omit id to paint every mesh.
- Each operation is { "tool": "meshwick_add_kit", "arguments": { ... } }.
- Tools: meshwick_add_kit, meshwick_add_lowpoly, meshwick_add_character, meshwick_add_primitive, meshwick_add_lathe, meshwick_add_extrude, meshwick_recipe, meshwick_set_environment, meshwick_set_shader, meshwick_camera, meshwick_budget, meshwick_add_light.
- 4 to 14 operations. Space objects so they do not occupy the same xz. Stack only when asked (crate on crate: upper y = 0.66).
- If the brief names a look (hologram, toon, lava, frost), add meshwick_set_shader after the meshes. Do not call meshwick_screenshot or meshwick_turntable inside the plan.
- Give the scene a short title and an environment: studio, dusk, noon, or night.
Example operations item: {"tool":"meshwick_add_kit","arguments":{"kit":"lantern","position":[1.2,0,0.4],"material":{"color":"#9aa0a6","texture":"metal","metalness":0.7,"roughness":0.3}}}`;

const BUILD_SCENE = {
  name: "build_scene",
  description: "Block out the Meshwick scene.",
  parameters: {
    type: "object",
    properties: {
      title: { type: "string" },
      environment: { type: "string", enum: ["studio", "dusk", "noon", "night"] },
      operations: { type: "array", items: { type: "object" } },
    },
    required: ["title", "operations"],
  },
};

/** Models wrap JSON in fences often enough that the call arguments are not the only path. */
function parseArguments(argumentsJson: string | null, text: string | null): unknown {
  if (argumentsJson) return JSON.parse(argumentsJson);
  if (!text) return null;
  return JSON.parse(text.replace(/^```(?:json)?/i, "").replace(/```$/, "").trim());
}

export const planAsset = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const raw = data as { prompt?: string; summary?: string };
    const prompt = String(raw?.prompt ?? "").trim().slice(0, 700);
    if (prompt.length < 2) throw new Error("Describe an asset first.");
    return { prompt, summary: String(raw?.summary ?? "").slice(0, 1200) };
  })
  .handler(async ({ data }): Promise<PlanResponse> => {
    const config = resolveAiConfig();
    if (!config) return { ok: false, error: `AI is not available in this environment. ${AI_ENV_HINT}` };

    const brief = `Brief: ${data.prompt}\n\nCurrent scene:\n${data.summary || "empty"}`;

    const attempt = async (repair: string | null): Promise<PlanAttempt> => {
      const reply = await requestToolCall(config, {
        system: SYSTEM,
        user: repair ? `${brief}\n\n${repair}` : brief,
        tool: BUILD_SCENE,
      });
      if (!reply.ok) return { ok: false, error: reply.error };
      let parsed: unknown = null;
      try {
        parsed = parseArguments(reply.argumentsJson, reply.text);
      } catch (error) {
        const detail = error instanceof Error ? error.message : "invalid JSON";
        return { ok: false, error: `The plan was not valid JSON: ${detail}` };
      }
      const plan = normalizeModelPlan(parsed);
      if (!plan) return { ok: false, error: "The model returned no usable tool calls" };
      return { ok: true, plan };
    };

    try {
      const outcome = await planWithRepair(attempt);
      if (!outcome.ok) {
        const detail = outcome.issues.length ? `: ${outcome.issues.slice(0, 3).join("; ")}` : "";
        return { ok: false, error: `${outcome.error}${detail}` };
      }
      return {
        ok: true,
        title: outcome.plan.title,
        environment: outcome.plan.environment,
        operationsJson: JSON.stringify(outcome.plan.operations),
        model: config.model,
        attempts: outcome.attempts,
        repaired: outcome.repaired,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : "Planning failed";
      return { ok: false, error: message };
    }
  });
