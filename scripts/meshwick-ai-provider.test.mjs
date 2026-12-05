import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { createServer } from "vite";

let server;
let ai;

before(async () => {
  server = await createServer({
    configFile: false,
    root: process.cwd(),
    appType: "custom",
    logLevel: "error",
    resolve: { alias: { "@": path.resolve(process.cwd(), "src") } },
    server: { middlewareMode: true },
  });
  ai = await server.ssrLoadModule("/src/lib/meshwick/ai.ts");
});

after(async () => {
  await server?.close();
});

const TOOL = {
  name: "build_scene",
  description: "Block out the scene.",
  parameters: { type: "object", properties: { title: { type: "string" } } },
};

/** A fetch stub that records the request and returns `body` as JSON. */
function stubFetch(status, body) {
  const calls = [];
  const impl = async (url, init) => {
    calls.push({ url, init, json: JSON.parse(init.body) });
    return new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    });
  };
  return { impl, calls };
}

describe("resolveAiConfig", () => {
  it("prefers Anthropic when only its key is present", () => {
    const config = ai.resolveAiConfig({ ANTHROPIC_API_KEY: "sk-ant" });
    assert.equal(config.provider, "anthropic");
    assert.equal(config.model, "claude-sonnet-4-5");
    assert.equal(config.baseUrl, "https://api.anthropic.com");
  });

  it("accepts any OpenAI-compatible endpoint through OPENAI_BASE_URL", () => {
    const config = ai.resolveAiConfig({
      OPENAI_API_KEY: "sk-local",
      OPENAI_BASE_URL: "http://127.0.0.1:11434/v1/",
      OPENAI_MODEL: "qwen2.5-coder",
    });
    assert.equal(config.provider, "openai");
    assert.equal(config.baseUrl, "http://127.0.0.1:11434/v1");
    assert.equal(config.model, "qwen2.5-coder");
  });

  it("honours AI_PROVIDER when both keys exist", () => {
    const config = ai.resolveAiConfig({
      ANTHROPIC_API_KEY: "sk-ant",
      OPENAI_API_KEY: "sk-openai",
      AI_PROVIDER: "OpenAI",
      AI_MODEL: "gpt-4.1",
    });
    assert.equal(config.provider, "openai");
    assert.equal(config.apiKey, "sk-openai");
    assert.equal(config.model, "gpt-4.1");
  });

  it("returns null without a key, or when the named provider has none", () => {
    assert.equal(ai.resolveAiConfig({}), null);
    assert.equal(ai.resolveAiConfig({ OPENAI_API_KEY: "   " }), null);
    assert.equal(ai.resolveAiConfig({ AI_PROVIDER: "anthropic", OPENAI_API_KEY: "sk" }), null);
  });

  it("ignores every configured key when the instance is pinned keyless", () => {
    for (const value of ["1", "true", "yes", "on", "TRUE"]) {
      assert.equal(
        ai.resolveAiConfig({
          ANTHROPIC_API_KEY: "sk-ant",
          OPENAI_API_KEY: "sk-openai",
          MESHWICK_FORGE_KEYLESS: value,
        }),
        null,
      );
    }
    assert.equal(ai.resolveAiConfig({ OPENAI_API_KEY: "sk", MESHWICK_FORGE_KEYLESS: "0" })?.provider, "openai");
    assert.equal(ai.resolveAiConfig({ OPENAI_API_KEY: "sk", MESHWICK_FORGE_KEYLESS: "" })?.provider, "openai");
  });
});

describe("requestToolCall", () => {
  it("sends an OpenAI chat-completions function call and reads its arguments", async () => {
    const stub = stubFetch(200, {
      choices: [{ message: { tool_calls: [{ function: { arguments: '{"title":"Gate"}' } }] } }],
    });
    const config = ai.resolveAiConfig({ OPENAI_API_KEY: "sk-openai" });
    const reply = await ai.requestToolCall(config, {
      system: "system text",
      user: "user text",
      tool: TOOL,
      fetchImpl: stub.impl,
    });
    assert.equal(reply.ok, true);
    assert.equal(reply.argumentsJson, '{"title":"Gate"}');
    assert.equal(stub.calls.length, 1);
    const { url, init, json } = stub.calls[0];
    assert.equal(url, "https://api.openai.com/v1/chat/completions");
    assert.equal(init.headers.authorization, "Bearer sk-openai");
    assert.equal(json.tool_choice.function.name, "build_scene");
    assert.equal(json.tools[0].function.parameters.type, "object");
    assert.equal(json.messages[0].role, "system");
  });

  it("falls back to prose content when the model answers without a tool call", async () => {
    const stub = stubFetch(200, { choices: [{ message: { content: "  {\"title\":\"X\"}  " } }] });
    const reply = await ai.requestToolCall(ai.resolveAiConfig({ OPENAI_API_KEY: "k" }), {
      system: "s",
      user: "u",
      tool: TOOL,
      fetchImpl: stub.impl,
    });
    assert.equal(reply.ok, true);
    assert.equal(reply.argumentsJson, null);
    assert.equal(reply.text, '{"title":"X"}');
  });

  it("sends Anthropic messages with a tool and reads tool_use input", async () => {
    const stub = stubFetch(200, {
      content: [
        { type: "text", text: "planning" },
        { type: "tool_use", name: "build_scene", input: { title: "Gate", operations: [] } },
      ],
    });
    const config = ai.resolveAiConfig({ ANTHROPIC_API_KEY: "sk-ant" });
    const reply = await ai.requestToolCall(config, {
      system: "system text",
      user: "user text",
      tool: TOOL,
      fetchImpl: stub.impl,
    });
    assert.equal(reply.ok, true);
    assert.deepEqual(JSON.parse(reply.argumentsJson), { title: "Gate", operations: [] });
    const { url, init, json } = stub.calls[0];
    assert.equal(url, "https://api.anthropic.com/v1/messages");
    assert.equal(init.headers["x-api-key"], "sk-ant");
    assert.equal(init.headers["anthropic-version"], "2023-06-01");
    assert.equal(json.system, "system text");
    assert.equal(json.messages[0].role, "user");
    assert.equal(json.tools[0].input_schema.type, "object");
    assert.deepEqual(json.tool_choice, { type: "tool", name: "build_scene" });
    assert.ok(json.max_tokens > 0);
  });

  it("reports HTTP failures with the provider name and server message", async () => {
    const stub = stubFetch(401, { error: { message: "invalid api key" } });
    const reply = await ai.requestToolCall(ai.resolveAiConfig({ OPENAI_API_KEY: "k" }), {
      system: "s",
      user: "u",
      tool: TOOL,
      fetchImpl: stub.impl,
    });
    assert.equal(reply.ok, false);
    assert.match(reply.error, /openai API error 401/);
    assert.match(reply.error, /invalid api key/);
  });

  it("reports transport failures instead of throwing", async () => {
    const reply = await ai.requestToolCall(ai.resolveAiConfig({ ANTHROPIC_API_KEY: "k" }), {
      system: "s",
      user: "u",
      tool: TOOL,
      fetchImpl: async () => {
        throw new Error("socket closed");
      },
    });
    assert.equal(reply.ok, false);
    assert.match(reply.error, /anthropic request failed: socket closed/);
  });
});
