import assert from "node:assert/strict";
import test from "node:test";

// The registry snapshots credentials when the module loads.
const original = process.env;
test.before(() => {
  process.env = { ...original, CHEAP_VERIFIER_API_KEY: "fixture", HUNTER_API_KEY: "fixture" };
});
test.after(() => { process.env = original; });

test("only contact can enrich or verify and a web restriction excludes both", async () => {
  const { toolsFor, capabilities, researchScope } = await import("../agent/lib/research");
  const { specialistPrompt } = await import("../agent/lib/prompt");
  const turn = {
    id: "restricted", status: "running",
    input: [{ kind: "text", text: "Web only for this check" }],
  } as const;
  const limited = researchScope("contact", turn).tools;
  assert.ok(limited.length && limited.every(t => t.group === "web"));
  for (const tool of ["contact_enrichment", "verify_email"]) {
    assert.ok(specialistPrompt("contact").includes(tool));
    assert.ok(!specialistPrompt("contact", turn).includes(tool));
    assert.ok(toolsFor("contact", ["contact"]).some(t => t.name === tool));
    assert.ok(toolsFor("contact").some(t => t.name === tool));
    for (const role of ["creator", "brand"] as const) {
      assert.ok(!toolsFor(role).some(t => t.name === tool));
      assert.ok(!specialistPrompt(role).includes(tool));
    }
    assert.deepEqual(capabilities.find(t => t.name === tool)?.roleIds, ["contact"]);
  }
});

test("follow-up verification can use the researcher's earlier evidence", async t => {
  const { research, toolsFor } = await import("../agent/lib/research");
  const tool = toolsFor("contact").find(t => t.name === "verify_email")!;
  const email = "team@example.com";
  const previous = [{
    url: "https://example.com/team", title: "Team", excerpt: email, id: "contact-11",
    observed: new Date().toISOString(), published: null, provider: "hunter",
  }];
  t.mock.method(globalThis, "fetch", async () => Response.json({ data: { email, outcome: "valid" } }));
  const result = await research("contact", tool, { email }, AbortSignal.timeout(1000), previous);
  assert.equal(result.sources[0].provider, "cheapverifier");
  assert.equal(result.sources[0].url, previous[0].url);
});
