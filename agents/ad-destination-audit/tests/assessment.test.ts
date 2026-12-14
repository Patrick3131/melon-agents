import assert from "node:assert/strict";
import test from "node:test";
import { scriptedAssessment } from "./scripted-assessment";
import { auditItem } from "../agent/lib/audit-destination";

test("the model can investigate past the old budget and fix submissions without restarting", async () => {
  const url = "https://example.invalid/catalog";
  let calls = 0;
  let inspections = 0;
  const prompts: string[] = [];
  const steps = Array.from({ length: 16 }, () => {
    calls++;
    const inspect = calls <= 13;
    const args = inspect
      ? { url }
      : {
          status: "unverified",
          primaryObservationId: calls === 14 ? "unknown" : "observation-1",
          evidence: "Terms unclear",
          issue: null,
          offerComparisons: [
            {
              referenceIndex: calls === 15 ? 2 : 0,
              advertisedOffer: null,
              observedOffer: null,
              evidence: "Terms unclear",
              status: "unverified",
              observationIds: ["observation-1"],
            },
          ],
        };
    return { name: inspect ? "inspect_page" : "submit_assessment", args };
  });
  const report = async (_id: string, title: string) => {
    if (title === "Started inspect_page") inspections++;
  };
  const result = await auditItem(
    { advertiser: "Example", ad: "Offer", url },
    {
      report,
      assessWithTools: scriptedAssessment(steps, report, prompts),
    },
    { web: async (_scope, run) => run([]) },
  );
  assert.equal(inspections, 13);
  assert.equal(prompts.length, 17);
  assert.match(prompts[14], /not recorded/);
  assert.match(prompts[15], /reference exactly once/);
  assert.doesNotMatch(prompts.join(" "), /remaining budget|tokens remaining/i);
  assert.equal(result.status, "unverified");
});
