import assert from "node:assert/strict";
import test from "node:test";
import { assessWithTools } from "@melon/agent-runtime";
import { auditItem } from "../agent/lib/audit-destination";

test("the model can investigate past the old budget and fix submissions without restarting", async (t) => {
  const url = "https://example.invalid/catalog";
  const before = process.env;
  process.env = { ...before, OPENAI_COMPATIBLE_BASE_URL: "https://model.invalid/v1",
    OPENAI_COMPATIBLE_MODEL: "fixture", OPENAI_COMPATIBLE_API_KEY: "fixture" };
  t.after(() => { process.env = before; });
  let calls = 0;
  let inspections = 0;
  const prompts: string[] = [];
  t.mock.method(globalThis, "fetch", async (_request: unknown, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    prompts.push(JSON.stringify(body.messages));
    calls++;
    const inspect = calls <= 13;
    const args = inspect ? { url } : {
      status: "unverified", primaryObservationId: calls === 14 ? "unknown" : "observation-1",
      evidence: "Terms unclear", issue: null,
      offerComparisons: [{ referenceIndex: calls === 15 ? 2 : 0, advertisedOffer: null,
        observedOffer: null, evidence: "Terms unclear", status: "unverified", observationIds: ["observation-1"] }],
    };
    return Response.json({ id: "response", created: 1, model: "fixture",
      choices: [{ index: 0, finish_reason: "tool_calls", message: { role: "assistant", content: null,
        tool_calls: [{ id: "tool-" + calls, type: "function",
          function: { name: inspect ? "inspect_page" : "submit_assessment", arguments: JSON.stringify(args) } }] } }],
      usage: { prompt_tokens: 30000, completion_tokens: 100, total_tokens: 30100 },
    });
  });
  const report = async (_id: string, title: string) => {
    if (title === "Started inspect_page") inspections++;
  };
  const result = await auditItem({ advertiser: "Example", ad: "Offer", url }, {
    report, assessWithTools: assessWithTools("test", report, async () => calls < 17),
  }, { web: async (_scope, run) => run([]) });
  assert.equal(inspections, 13);
  assert.equal(calls, 16);
  assert.match(prompts[14], /not recorded/);
  assert.match(prompts[15], /reference exactly once/);
  assert.doesNotMatch(prompts.join(" "), /remaining budget|tokens remaining/i);
  assert.equal(result.status, "unverified");
});
