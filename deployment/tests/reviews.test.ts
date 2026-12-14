import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { ReviewError, type Json } from "@melon/agent-contract";
import audit from "@melon/ad-destination-audit/definition";

const dir = mkdtempSync(join(tmpdir(), "melon-reviews-"));
process.env.WORKFLOW_LOCAL_DATA_DIR = dir;
after(() => rmSync(dir, { recursive: true, force: true }));
const { claim, reserve, saveEvent, events, readRun, progressFor } = await import("../../apps/backend/src/store");
const { itemId, noteAttemptError, reconcileReviews } = await import("../../apps/backend/src/runs/reviews");

const domain = "example.invalid";
function destination(variant: number) {
  return { label: "One ad", input: { advertiser: "Shop", domain, ad: "One ad",
    url: "https://example.invalid/shop?variant=" + variant } };
}
function verdict(variant: number) {
  return { ...destination(variant).input, status: "healthy", attempts: 1,
    evidence: "Available", checkedAt: "2026-12-11T21:15:00Z", finalUrl: null };
}
async function start(id: string, count: number) {
  await reserve(id, audit.definition.id, "Audit", audit.definition.version, { domains: [domain] }, count);
  await claim(id, "workflow");
}
test("a replay cannot move failures, duplicate a variant or overwrite an already saved verdict", async () => {
  const run = "replay";
  const queue = [57, 58, 59, 60, 61, 62, 63, 64].map(destination);
  await start(run, queue.length);
  const key = (n: number) => itemId(audit, n, destination(n).input);
  assert.notEqual(key(57), key(58));
  assert.notEqual(key(57), itemId(audit, 57, { ...destination(57).input, domain: "other.example" }));
  // A retry can write the same record twice or report an error after its commit.
  for (const n of [61, 60, 57, 59, 60, 58, 62]) {
    const output = verdict(n);
    await saveEvent(run, { id: key(n), parent: "run", title: "One ad",
      data: { input: destination(n).input, output } });
  }
  for (const n of [57, 59, 62, 64]) await noteAttemptError(run, key(n), new ReviewError("model"));
  const results = await reconcileReviews(run, audit, queue);
  assert.deepEqual(results.slice(0, 6), [57, 58, 59, 60, 61, 62].map(verdict));
  assert.deepEqual(results[6], audit.failedItem!(destination(63).input, "interrupted"));
  assert.deepEqual(results[7], audit.failedItem!(destination(64).input, "model"));
  assert.deepEqual(await reconcileReviews(run, audit, queue.toReversed()), results.toReversed());
  assert.equal((await events(run)).filter(e => e.parent === "run").length, 8);
  const progress = await progressFor((await readRun(run))!, { unit: "pages", help: "", setupLabels: [] });
  assert.equal(progress.failed, 2);
  assert.equal(progress.completed, 6);
  assert.doesNotThrow(() => audit.finish(results));
  assert.throws(() => audit.finish([...results, audit.failedItem!(destination(57).input)]), /Duplicate/);
});

test("reject a persisted verdict for another destination, even when counts match", async () => {
  await start("wrong", 1);
  const item = destination(1);
  await saveEvent("wrong", { id: itemId(audit, 0, item.input), parent: "run", title: item.label,
    data: { input: item.input, output: verdict(2) } });
  await assert.rejects(reconcileReviews("wrong", audit, [item]), /does not match/);
});

test("provider exception text never enters failure output or activity", async () => {
  await start("private", 1);
  const item = destination(1);
  await noteAttemptError("private", itemId(audit, 0, item.input), new Error("sensitive provider data"));
  const rows: Json[] = await reconcileReviews("private", audit, [item]);
  assert.doesNotMatch(JSON.stringify([rows, await events("private")]), /sensitive provider data/);
  assert.deepEqual(rows[0], audit.failedItem!(item.input, "review"));
});

test("rebuild a historical report by URL without changing its stored activity or result", async () => {
  const { recoverReport } = await import("../../apps/backend/src/runs/reviews");
  const { settle } = await import("../../apps/backend/src/store");
  const id = "legacy";
  const queue = [1, 2, 3].map(destination);
  await start(id, queue.length);
  await saveEvent(id, { id: "discovery-0", title: domain, data: { output: queue } });
  await saveEvent(id, { id: "000001", parent: "run", title: "One ad",
    data: { input: queue[2].input, output: verdict(3) } });
  await saveEvent(id, { id: "000002/attempt/limit", parent: "000002", title: "Assessment budget reached",
    data: { consumed: 160000 } });
  await saveEvent(id, { id: "000002", parent: "run", title: "Review failed: One ad",
    data: { input: queue[0].input, output: { failedReview: queue[0].input } } });
  const original = { advertisers: [], failedReviews: [queue[2].input, queue[2].input] };
  await settle(id, "completed", original);
  const run = (await readRun(id))!;
  run.progress = await progressFor(run, { setupLabels: [], help: "", unit: "pages" });
  await recoverReport(run, audit);
  assert.match(run.reportNote!, /rebuilt/);
  assert.equal(run.progress.failed, 2);
  assert.deepEqual(run.result, audit.finish([
    audit.failedItem!(queue[0].input, "legacyBudget"),
    audit.failedItem!(queue[1].input, "interrupted"), verdict(3),
  ]));
  assert.deepEqual((await readRun(id))!.result, original);
  assert.equal((await events(id)).length, 4);
});
