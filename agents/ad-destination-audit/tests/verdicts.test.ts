import assert from "node:assert/strict";
import test from "node:test";
import { correctVerdicts } from "../evals/verdicts";

test("reporting every label against the wrong destinations fails grading", () => {
  const report = "example.invalid/catalog healthy\nexample.invalid/retired confirmed broken\nexample.invalid/restricted unverified";
  assert.ok(correctVerdicts(report));
  assert.ok(!correctVerdicts(report.replace("retired","temp").replace("restricted","retired").replace("temp","restricted")));
});
