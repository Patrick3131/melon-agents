import { test } from "node:test";
import assert from "node:assert/strict";
import { Bash } from "just-bash";
import { script } from "../agent/lib/analysis";

const coverage = {
  type: "coverage",
  country: "US",
  date: "2026-01-01",
  run: "A",
  coverage: [{ watch: "meta:page:2", status: "sampled" }],
  uniqueAds: 1,
  keywordSightings: null,
};
const ad = {
  type: "ad",
  run: "A",
  platform: "meta",
  id: "1",
  name: "B",
  owner: "2",
  queries: ["meta:page:2", "meta:keyword:crm"],
  fields: { headline: "Hello", "card 0 body": "SAVE *.$(test)" },
};
function run(rows: unknown[]) {
  const data = rows.map((row) => JSON.stringify(row)).join("\n");
  return new Bash({ files: { "/data": data, "/helper": script } }).exec(
    "bash /helper /data 'save *.$(test)'",
  );
}
test("literal phrases, missing copy, attribution, duplicate and cross-network IDs", async () => {
  const out = await run([
    { ...coverage, uniqueAds: 3 },
    ad,
    ad,
    { ...ad, platform: "linkedin", fields: {}, queries: ["linkedin:keyword:crm"] },
    { ...ad, id: "3", owner: "" },
  ]);
  assert.equal(out.exitCode, 0, out.stderr);
  const [p] = JSON.parse(out.stdout).periods;
  assert.equal(p.unattributed, 1);
  assert.equal(p.keywordSightings, null);
  const known = p.groups.find((g: { source: string }) => g.source === "page");
  assert.equal(known.matches, 1);
  assert.equal(known.share, 1);
  assert.equal(known.overlap, 1);
  assert.equal(p.groups.find((g: { source: string }) => g.source === "keyword").share, null);
});
test("losing a copy field is not an edit, market and selector differences surface", async () => {
  const later = { ...coverage, date: "2026-01-02", run: "B", country: "DE", coverage: [] };
  const out = await run([later, { ...ad, run: "B", fields: { headline: "Hello" } }, coverage, ad]);
  const comparison = JSON.parse(out.stdout);
  assert.equal(comparison.matchedCopyEdits, 0);
  assert.equal(comparison.marketChanged, true);
  assert.equal(comparison.selectorsChanged, true);
  assert.equal(comparison.coverageChanged, true);
  assert.equal(comparison.periods[0].run, "A");
});
test("reject incomplete, orphaned and repeated exports", async () => {
  for (const rows of [[coverage], [coverage, { ...ad, run: "x" }], [coverage, coverage, ad], [{}]]) {
    const out = await run(rows);
    assert.notEqual(out.exitCode, 0, out.stdout);
  }
});
