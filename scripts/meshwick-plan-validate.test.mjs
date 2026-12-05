import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { createServer } from "vite";

let server;
let validate;

before(async () => {
  server = await createServer({
    configFile: false,
    root: process.cwd(),
    appType: "custom",
    logLevel: "error",
    resolve: { alias: { "@": path.resolve(process.cwd(), "src") } },
    server: { middlewareMode: true },
  });
  validate = await server.ssrLoadModule("/src/lib/meshwick/plan-validate.ts");
});

after(async () => {
  await server?.close();
});

const call = (tool, args = {}) => ({ tool, arguments: args });
const plan = (operations) => ({ title: "Test", operations });

describe("planIssues", () => {
  it("accepts a plan built from registered tools and required arguments", () => {
    assert.deepEqual(
      validate.planIssues([
        call("meshwick_add_kit", { kit: "crate", position: [0, 0, 0] }),
        call("meshwick_set_environment", { environment: "dusk" }),
      ]),
      [],
    );
  });

  it("names an unknown tool and the operation that used it", () => {
    const issues = validate.planIssues([
      call("meshwick_add_kit", { kit: "crate" }),
      call("meshwick_add_castle", { keep: true }),
    ]);
    assert.equal(issues.length, 1);
    assert.match(issues[0], /operation 2/);
    assert.match(issues[0], /meshwick_add_castle/);
  });

  it("names a missing required argument", () => {
    const issues = validate.planIssues([call("meshwick_add_kit", { position: [0, 0, 0] })]);
    assert.equal(issues.length, 1);
    assert.match(issues[0], /meshwick_add_kit/);
    assert.match(issues[0], /missing required argument "kit"/);
  });

  it("rejects a value outside the tool's enum and lists the real options", () => {
    const issues = validate.planIssues([call("meshwick_add_kit", { kit: "castle" })]);
    assert.equal(issues.length, 1);
    assert.match(issues[0], /"castle"/);
    assert.match(issues[0], /crate/);
  });

  it("reports each bad operation separately", () => {
    const issues = validate.planIssues([
      call("meshwick_add_kit", {}),
      call("meshwick_add_primitive", { shape: "blob" }),
    ]);
    assert.equal(issues.length, 2);
    assert.match(issues[0], /operation 1/);
    assert.match(issues[1], /operation 2/);
  });
});

describe("planWithRepair", () => {
  it("does not retry a plan that validates", async () => {
    const seen = [];
    const outcome = await validate.planWithRepair(async (repair) => {
      seen.push(repair);
      return { ok: true, plan: plan([call("meshwick_add_kit", { kit: "crate" })]) };
    });
    assert.equal(outcome.ok, true);
    assert.equal(outcome.attempts, 1);
    assert.equal(outcome.repaired, false);
    assert.deepEqual(seen, [null]);
  });

  it("returns the validator's complaints to the model once", async () => {
    const seen = [];
    const outcome = await validate.planWithRepair(async (repair) => {
      seen.push(repair);
      if (repair === null) return { ok: true, plan: plan([call("meshwick_add_kit", {})]) };
      return { ok: true, plan: plan([call("meshwick_add_kit", { kit: "crate" })]) };
    });
    assert.equal(outcome.ok, true);
    assert.equal(outcome.attempts, 2);
    assert.equal(outcome.repaired, true);
    assert.match(seen[1], /missing required argument "kit"/);
    assert.match(seen[1], /corrected build_scene/);
  });

  it("retries a transport failure with the error attached", async () => {
    const seen = [];
    const outcome = await validate.planWithRepair(async (repair) => {
      seen.push(repair);
      if (repair === null) return { ok: false, error: "openai API error 429" };
      return { ok: true, plan: plan([call("meshwick_add_kit", { kit: "crate" })]) };
    });
    assert.equal(outcome.ok, true);
    assert.equal(outcome.attempts, 2);
    assert.match(seen[1], /429/);
  });

  it("gives up after the allowance and reports both the error and the issues", async () => {
    const outcome = await validate.planWithRepair(async () => ({
      ok: true,
      plan: plan([call("meshwick_add_kit", {})]),
    }));
    assert.equal(outcome.ok, false);
    assert.equal(outcome.attempts, 2);
    assert.match(outcome.error, /missing required argument "kit"/);
    assert.equal(outcome.issues.length, 1);
  });

  it("keeps failing transport errors as the reported reason", async () => {
    const outcome = await validate.planWithRepair(async () => ({ ok: false, error: "model said no" }));
    assert.equal(outcome.ok, false);
    assert.equal(outcome.error, "model said no");
    assert.equal(outcome.attempts, 2);
  });
});
