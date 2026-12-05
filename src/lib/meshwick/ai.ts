/**
 * LLM bridge for the Forge planner.
 *
 * Two request shapes are enough to reach almost every hosted model:
 *
 * - **OpenAI-compatible** (`POST {base}/chat/completions`) covers OpenAI,
 *   Azure OpenAI gateways, OpenRouter, Groq, Together, vLLM, LM Studio and
 *   Ollama's OpenAI shim. `OPENAI_BASE_URL` is the seam that makes those work
 *   without a code change.
 * - **Anthropic** (`POST {base}/v1/messages`) covers Claude, with native tool
 *   use instead of function calls.
 *
 * Selection is explicit when `AI_PROVIDER` is set, otherwise whichever key is
 * present wins (`ANTHROPIC_API_KEY` first, then `OPENAI_API_KEY`). Nothing here
 * is imported by the browser bundle: `plan-asset.ts` calls it from a server
 * function only.
 *
 * `MESHWICK_FORGE_KEYLESS=1` beats every key: a public instance runs on the
 * pattern planner, so a visitor cannot spend the owner's credits even if a key
 * was left in the hosted environment.
 */

export type AiProvider = "openai" | "anthropic";

export type AiConfig = {
  provider: AiProvider;
  apiKey: string;
  /** No trailing slash. */
  baseUrl: string;
  model: string;
};

export type AiEnv = Record<string, string | undefined>;

/** A tool the model must call, in the neutral shape both providers accept. */
export type AiTool = {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
};

export type AiToolReply =
  | { ok: true; argumentsJson: string | null; text: string | null }
  | { ok: false; error: string };

export type AiToolRequest = {
  system: string;
  user: string;
  tool: AiTool;
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
  /** Injected in tests; defaults to the global fetch. */
  fetchImpl?: typeof fetch;
};

const DEFAULT_BASE_URL: Record<AiProvider, string> = {
  openai: "https://api.openai.com/v1",
  anthropic: "https://api.anthropic.com",
};

const DEFAULT_MODEL: Record<AiProvider, string> = {
  openai: "gpt-4.1-mini",
  anthropic: "claude-sonnet-4-5",
};

export const AI_ENV_HINT =
  "Set OPENAI_API_KEY (any OpenAI-compatible endpoint) or ANTHROPIC_API_KEY to enable it";

function read(env: AiEnv, key: string): string | undefined {
  const value = env[key];
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

function trimBaseUrl(url: string): string {
  return url.replace(/\/+$/, "");
}

function isOn(env: AiEnv, key: string): boolean {
  const value = read(env, key)?.toLowerCase();
  return value === "1" || value === "true" || value === "yes" || value === "on";
}

/**
 * Resolve provider settings from the environment, or `null` when no usable key
 * is configured. `AI_PROVIDER` may name a provider, but it never invents a key:
 * naming one without its key is a configuration error, reported as null.
 */
export function resolveAiConfig(env: AiEnv = process.env): AiConfig | null {
  // Checked before the keys, so the flag cannot be defeated by a configured key.
  if (isOn(env, "MESHWICK_FORGE_KEYLESS")) return null;
  const anthropicKey = read(env, "ANTHROPIC_API_KEY");
  const openaiKey = read(env, "OPENAI_API_KEY");
  const requested = read(env, "AI_PROVIDER")?.toLowerCase();

  let provider: AiProvider | null = null;
  if (requested === "anthropic" || requested === "openai") provider = requested;
  else if (anthropicKey) provider = "anthropic";
  else if (openaiKey) provider = "openai";
  if (!provider) return null;

  const apiKey = provider === "anthropic" ? anthropicKey : openaiKey;
  if (!apiKey) return null;

  const baseUrl =
    read(env, "AI_BASE_URL") ??
    read(env, provider === "anthropic" ? "ANTHROPIC_BASE_URL" : "OPENAI_BASE_URL") ??
    DEFAULT_BASE_URL[provider];
  const model =
    read(env, "AI_MODEL") ??
    read(env, provider === "anthropic" ? "ANTHROPIC_MODEL" : "OPENAI_MODEL") ??
    DEFAULT_MODEL[provider];

  return { provider, apiKey, baseUrl: trimBaseUrl(baseUrl), model };
}

async function errorDetail(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as
      | { error?: { message?: string } | string; message?: string }
      | null;
    const raw = body?.error;
    const message =
      typeof raw === "string" ? raw : (raw?.message ?? body?.message ?? "");
    return message ? `: ${message.slice(0, 200)}` : "";
  } catch {
    return "";
  }
}

/**
 * Ask the model to call `tool` once and return the raw arguments.
 *
 * Returns `argumentsJson: null` when the model answered in prose instead — the
 * caller can still try to parse that (models routinely wrap JSON in fences).
 */
export async function requestToolCall(
  config: AiConfig,
  request: AiToolRequest,
): Promise<AiToolReply> {
  const fetchImpl = request.fetchImpl ?? fetch;
  const temperature = request.temperature ?? 0.4;
  const maxTokens = request.maxTokens ?? 1400;

  const url =
    config.provider === "anthropic"
      ? `${config.baseUrl}/v1/messages`
      : `${config.baseUrl}/chat/completions`;

  const headers: Record<string, string> = { "content-type": "application/json" };
  let body: Record<string, unknown>;

  if (config.provider === "anthropic") {
    headers["x-api-key"] = config.apiKey;
    headers["anthropic-version"] = "2023-06-01";
    body = {
      model: config.model,
      max_tokens: maxTokens,
      temperature,
      system: request.system,
      messages: [{ role: "user", content: request.user }],
      tools: [
        {
          name: request.tool.name,
          description: request.tool.description,
          input_schema: request.tool.parameters,
        },
      ],
      tool_choice: { type: "tool", name: request.tool.name },
    };
  } else {
    headers.authorization = `Bearer ${config.apiKey}`;
    body = {
      model: config.model,
      temperature,
      max_tokens: maxTokens,
      messages: [
        { role: "system", content: request.system },
        { role: "user", content: request.user },
      ],
      tools: [
        {
          type: "function",
          function: {
            name: request.tool.name,
            description: request.tool.description,
            parameters: request.tool.parameters,
          },
        },
      ],
      tool_choice: { type: "function", function: { name: request.tool.name } },
    };
  }

  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: "POST",
      signal: AbortSignal.timeout(request.timeoutMs ?? 20000),
      headers,
      body: JSON.stringify(body),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "request failed";
    return { ok: false, error: `${config.provider} request failed: ${message}` };
  }

  if (!response.ok) {
    const detail = await errorDetail(response);
    return { ok: false, error: `${config.provider} API error ${response.status}${detail}` };
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    return { ok: false, error: `${config.provider} returned a non-JSON response` };
  }

  if (config.provider === "anthropic") {
    const content = (payload as { content?: { type?: string; text?: string; input?: unknown }[] })
      .content;
    if (!Array.isArray(content)) {
      return { ok: false, error: "Anthropic returned no message content" };
    }
    const toolUse = content.find((block) => block?.type === "tool_use");
    const text = content
      .filter((block) => block?.type === "text" && typeof block.text === "string")
      .map((block) => block.text)
      .join("\n")
      .trim();
    return {
      ok: true,
      argumentsJson: toolUse ? JSON.stringify(toolUse.input ?? {}) : null,
      text: text || null,
    };
  }

  const message = (payload as {
    choices?: {
      message?: {
        content?: string | null;
        tool_calls?: { function?: { arguments?: string } }[];
      };
    }[];
  }).choices?.[0]?.message;
  return {
    ok: true,
    argumentsJson: message?.tool_calls?.[0]?.function?.arguments ?? null,
    text: message?.content?.trim() || null,
  };
}
