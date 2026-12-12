import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { PermanentError } from "@melon/agent-contract";
import { assessWithTools } from "@melon/agent-runtime";
import { runAudit } from "../agent/lib/run";
import { auditResult } from "../contracts/audit-result";
import { exampleAds } from "../examples/pages";
import demo from "../examples/output.json";

function mockModel(t: TestContext, calls: string[], targets: string[] = []) {
  const before = process.env;
  process.env = {
    OPENAI_COMPATIBLE_BASE_URL: "https://model.invalid/v1",
    OPENAI_COMPATIBLE_MODEL: "fixture",
    OPENAI_COMPATIBLE_API_KEY: "fixture",
  };
  t.after(() => {
    process.env = before;
  });
  const fetch = t.mock.method(globalThis, "fetch", async () => {
    const name = calls.shift();
    // Fail fast if a regression would cause another model step.
    if (!name) return Response.json({ error: { message: "Unexpected request" } }, { status: 400 });
    const args =
      name === "submit_assessment" ? { summary: "Done" } : name === "inspect_pages" ? { targets } : {};
    return Response.json({
      id: "response",
      created: 1,
      model: "fixture",
      choices: [
        {
          index: 0,
          finish_reason: "tool_calls",
          message: {
            role: "assistant",
            content: null,
            tool_calls: [
              {
                id: "call-" + calls.length,
                type: "function",
                function: { name, arguments: JSON.stringify(args) },
              },
            ],
          },
        },
      ],
      usage: { prompt_tokens: 2, completion_tokens: 2, total_tokens: 4 },
    });
  });
  return fetch.mock;
}

test("standalone discovery stops after one model call and preserves provider setup guidance", async (t) => {
  const requests = mockModel(t, ["discover_ads"]);
  await assert.rejects(runAudit({ domains: ["example.com"] }), (error) => {
    assert.ok(error instanceof PermanentError);
    assert.match(error.message, /DISCOVERY_BASE_URL/);
    return true;
  });
  assert.equal(requests.callCount(), 1);
});

test("a recoverable tool error still allows the model to finish", async (t) => {
  const requests = mockModel(t, ["inspect", "submit_assessment"]);
  const assess = assessWithTools(
    "test",
    async () => {},
    async () => true,
  );
  const result = await assess({
    instructions: "Inspect a page and summarize the result.",
    input: {},
    tools: [
      {
        name: "inspect",
        description: "Inspect a page",
        inputSchema: { type: "object" },
        async execute() {
          throw new Error("Temporarily unavailable");
        },
      },
    ],
    outputSchema: { type: "object", properties: { summary: { type: "string" } } },
  });
  assert.deepEqual(result, { summary: "Done" });
  assert.equal(requests.callCount(), 2);
});

test("retrying a report with no failures gives a clear message without any model calls", async (t) => {
  const requests = mockModel(t, []);
  await assert.rejects(runAudit(demo, true), /No failed reviews to retry/);
  await assert.rejects(runAudit({ ...demo, failedReviews: [] }, true), /No failed reviews to retry/);
  assert.equal(requests.callCount(), 0);
});

test("retrying a synthetic report bypasses live web provider setup", async (t) => {
  const retired = auditResult.parse(demo).advertisers[0].findings.find((row) => row.issue === "missing_page");
  assert.ok(retired?.primaryObservationId);
  const target = retired.primaryObservationId.split("-observation-")[0];
  const requests = mockModel(t, ["discover_ads", "inspect_pages", "submit_assessment"], [target]);
  process.env.WEB_TOOLS_PROVIDER = "invalid";
  const { advertiser, ad, url, domain, references } = retired;
  const failedReviews = [{ advertiser, ad, url, domain, references }];
  const result = await runAudit({ advertisers: [], failedReviews }, true);
  assert.equal(requests.callCount(), 3);
  assert.equal(result.advertisers[0].findings[0].issue, "missing_page");
});

test("offline report includes all synthetic ads, coverage and traceable comparisons", () => {
  const result = auditResult.parse(demo);
  const rows = result.advertisers.flatMap((advertiser) => advertiser.findings);
  assert.equal(result.coverage?.[0].destinationsChecked, exampleAds.length);
  assert.equal(result.coverage?.[0].complete, true);
  assert.deepEqual(
    rows.map((row) => row.status),
    ["healthy", "confirmed broken", "unverified"],
  );
  for (const [i, row] of rows.entries()) {
    assert.equal(row.url, exampleAds[i].url);
    assert.equal(row.ad, exampleAds[i].ad);
    const ref = row.references?.[0];
    assert.equal(ref?.adId, "example-" + (i + 1));
    const comparison = row.offerComparisons?.[0];
    assert.equal(comparison?.referenceIndex, 0);
    assert.ok(row.primaryObservationId && comparison?.observationIds.includes(row.primaryObservationId));
    for (const id of comparison.observationIds)
      assert.ok(row.observations?.some((o) => o.id === id && o.requestedUrl === row.url));
  }
});
