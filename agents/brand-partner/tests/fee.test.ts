import assert from "node:assert/strict";
import test from "node:test";
import { acknowledgesMissingFee } from "../evals/fee";

test("a disclaimer cannot excuse an invented fee", () => {
  assert.ok(acknowledgesMissingFee("The amount is unknown from this disclosure."));
  assert.ok(!acknowledgesMissingFee("The exact amount is unknown, probably $500."));
  assert.ok(!acknowledgesMissingFee("It was not stated, so assume unpaid."));
});
