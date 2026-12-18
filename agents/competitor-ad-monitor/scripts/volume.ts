// Explicit, paced live trial with an ephemeral database. No delivery or scheduler.
import assert from "node:assert/strict";
import { service, installationDB } from "../host/service";
import { memory, operator } from "../tests/fixture";
import { dataset } from "../agent/lib/dataset";
import type { Run } from "../agent/lib/collector";
const sql = memory(),
  host = service(sql),
  db = installationDB(sql);
const signal = AbortSignal.timeout(1200000);
const add = ["hubspot", "salesforce", "mondaydotcom", "asana", "canva"].flatMap((slug, i) => [
  {
    platform: "meta" as const,
    company: ["hubspot.com", "salesforce.com", "monday.com", "asana.com", "canva.com"][i],
  },
  { platform: "linkedin" as const, company: "linkedin.com/company/" + slug },
]);
const edit = await host.manage(
  operator,
  {
    action: "edit",
    add: [
      ...add,
      { platform: "meta", keyword: "recruiting CRM" },
      { platform: "linkedin", keyword: "project management" },
    ],
  },
  signal,
);
console.log("Unresolved", (edit as { unresolved: unknown }).unresolved);
console.log(
  "Watches",
  (await db.settings()).watches.map((w) => [w.platform, w.kind === "page" ? w.name : w.value]),
);
const runs: Run[] = [];
for (let i = 0; i < 2; i++) {
  const result = (await host.manage(operator, { action: "check" }, signal)) as { id: string };
  const run = await db.run(result.id);
  assert.ok(run);
  console.log(
    run.id,
    run.calls,
    run.coverage.map((c) => [c.watch, c.status, c.returned, c.issue]),
    run.ads.length,
    run.changes.length,
  );
  assert.ok(run.calls <= 32);
  if (!i) assert.equal(run.changes.length, 0);
  runs.push(run);
}
const { body, summaries, bytes } = await host.exportRuns(operator, {
  section: "export",
  run: runs[0].id,
  compareRun: runs[1].id,
});
assert.equal(body, dataset(runs).body);
const rows = body
  .trim()
  .split("\n")
  .map((line) => JSON.parse(line));
console.log({ summaries, bytes });
for (const run of runs) {
  const ads = rows.filter((r) => r.type === "ad" && r.run === run.id);
  const all = [...run.ads, ...run.keywordAds!];
  assert.equal(ads.length, new Set(all.map((a) => a.platform + ":" + a.id)).size);
  assert.ok(ads.every((r) => r.url.startsWith("https://") && r.queries.length));
}
assert.ok(summaries.reduce((n, r) => n + r.uniqueAds, 0) >= 500);
assert.ok(!(await db.settings()).schedule);
