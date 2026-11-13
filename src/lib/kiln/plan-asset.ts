import { createServerFn } from "@tanstack/react-start";
import { EXTRUDES, KITS, LATHES, PRIMITIVES, RECIPES, TEXTURES, type EnvironmentId } from "./types";
import { LOWPOLY } from "./lowpoly";
import { SHADERS } from "./shaders";
import { normalizeModelPlan } from "./planner";

export type PlanResponse =
  | { ok: true; title: string; environment?: EnvironmentId; operationsJson: string }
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

export const planAsset = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const raw = data as { prompt?: string; summary?: string };
    const prompt = String(raw?.prompt ?? "").trim().slice(0, 700);
    if (prompt.length < 2) throw new Error("Describe an asset first.");
    return { prompt, summary: String(raw?.summary ?? "").slice(0, 1200) };
  })
  .handler(async ({ data }): Promise<PlanResponse> => {
    const apiKey = process.env.XAI_API_KEY;
    if (!apiKey) return { ok: false, error: "AI is not available in this environment" };
    try {
      const res = await fetch("https://api.x.ai/v1/chat/completions", {
        method: "POST",
        signal: AbortSignal.timeout(20000),
        headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
          model: "grok-4.5",
          temperature: 0.4,
          max_tokens: 1400,
          messages: [
            { role: "system", content: SYSTEM },
            { role: "user", content: `Brief: ${data.prompt}\n\nCurrent scene:\n${data.summary || "empty"}` },
          ],
          tools: [
            {
              type: "function",
              function: {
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
              },
            },
          ],
          tool_choice: { type: "function", function: { name: "build_scene" } },
        }),
      });
      if (!res.ok) return { ok: false, error: `xAI API error ${res.status}` };
      const body = (await res.json()) as {
        choices?: { message?: { content?: string; tool_calls?: { function?: { arguments?: string } }[] } }[];
      };
      const message = body.choices?.[0]?.message;
      const argumentText = message?.tool_calls?.[0]?.function?.arguments;
      let parsed: unknown = null;
      if (argumentText) {
        parsed = JSON.parse(argumentText);
      } else if (message?.content) {
        const cleaned = message.content.replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
        parsed = JSON.parse(cleaned);
      }
      const plan = normalizeModelPlan(parsed);
      if (!plan) return { ok: false, error: "The model returned no usable tool calls" };
      return {
        ok: true,
        title: plan.title,
        environment: plan.environment,
        operationsJson: JSON.stringify(plan.operations),
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : "Planning failed";
      return { ok: false, error: message };
    }
  });
