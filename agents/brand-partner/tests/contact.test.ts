import assert from "node:assert/strict";
import test from "node:test";
import { readStudy, studyMessage } from "../contracts";

test("only contact can enrich or verify and a web restriction excludes both", async () => {
  process.env.CHEAP_VERIFIER_API_KEY = "fixture";
  process.env.HUNTER_API_KEY = "fixture";
  const { toolsFor, capabilities } = await import("../agent/lib/research");
  assert.ok(toolsFor("contact", ["web"]).every(t => t.group === "web"));
  for (const tool of ["contact_enrichment", "verify_email"]) {
    assert.ok(toolsFor("contact", ["contact"]).some(t => t.name === tool));
    assert.ok(toolsFor("contact").some(t => t.name === tool));
    for (const role of ["creator", "brand"] as const)
      assert.ok(!toolsFor(role).some(t => t.name === tool));
    assert.deepEqual(capabilities.find(t => t.name === tool)?.roleIds, ["contact"]);
  }
});

test("follow-up verification can use the coordinator's earlier evidence", async t => {
  const { research, toolsFor } = await import("../agent/lib/research");
  const tool = toolsFor("contact").find(t => t.name === "verify_email")!;
  const email = "team@example.com";
  const previous = [{
    url: "https://example.com/team", title: "Team", excerpt: email, id: "contact-11",
    observed: new Date().toISOString(), published: null, provider: "hunter",
  }];
  const header = readStudy(studyMessage({ assignment: crypto.randomUUID(), groups: [] }, { previous }));
  t.mock.method(globalThis, "fetch", async () => Response.json({ data: { email, outcome: "valid" } }));
  const result = await research("contact", tool, { email }, AbortSignal.timeout(1000), header?.previous);
  assert.equal(result.sources[0].provider, "cheapverifier");
  assert.equal(result.sources[0].url, previous[0].url);
});
