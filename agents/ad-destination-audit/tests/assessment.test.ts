import assert from "node:assert/strict";
import test from "node:test";
import { scriptedAssessment } from "./scripted-assessment";
import { auditItem } from "../agent/lib/audit-destination";

test("an assessment can correct unknown evidence and invalid offer references in one attempt", async () => {
  const url = "https://example.invalid/catalog";
  const submit = (primaryObservationId: string, referenceIndex: number) => ({
    name: "submit_assessment",
    args: {
      status: "unverified",
      primaryObservationId,
      evidence: "Terms unclear",
      issue: null,
      offerComparisons: [{
        referenceIndex,
        advertisedOffer: null,
        observedOffer: null,
        evidence: "Terms unclear",
        status: "unverified",
        observationIds: ["observation-1"],
      }],
    },
  });
  const steps = [
    { name: "inspect_page", args: { url } },
    submit("unknown", 0),
    submit("observation-1", 2),
    submit("observation-1", 0),
  ];
  const transcript: string[] = [];
  const report = async () => {};
  const result = await auditItem(
    { advertiser: "Example", ad: "Offer", url },
    { report, assessWithTools: scriptedAssessment(steps, report, transcript) },
    { web: async (_scope, run) => run([]) },
  );
  const [, , unknownEvidence, wrongReference] = transcript;
  assert.match(unknownEvidence, /not recorded/);
  assert.match(wrongReference, /reference exactly once/);
  assert.equal(result.status, "unverified");
});
