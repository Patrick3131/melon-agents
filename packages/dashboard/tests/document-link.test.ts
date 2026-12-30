import test from "node:test";
import assert from "node:assert/strict";
import { documentLink } from "../lib/document-link";

test("workspace links resolve evidence beside the plan and stay inside the collection", () => {
  const link = (href: string) => documentLink("research/ads/plan.md", href, path => "/files/" + path);
  assert.equal(link("advertisers.csv"), "/files/research/ads/advertisers.csv");
  assert.equal(link(".././new%20plan.md#intro"), "/files/research/new plan.md#intro");
  assert.equal(link("https://example.org"), "https://example.org");
  for (const path of ["../../../a", "../../%2e%2e/a", "%2froot", "a%5cb", "%xy"])
    assert.equal(link(path), undefined);
});
