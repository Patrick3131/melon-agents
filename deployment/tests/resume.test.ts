import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import audit from "@melon/ad-destination-audit/definition";

const dir = mkdtempSync(join(tmpdir(), "resume-"));
process.env.WORKFLOW_LOCAL_DATA_DIR = dir;
after(() => rmSync(dir, { recursive: true, force: true }));
const { claim, claimResume, events, listRuns, readRun, reserve, saveEvent, settle, sql } = await import("../../apps/backend/src/store");
const { canResume, historyEvents, resolveRun } = await import("../../apps/backend/src/runs/resume");

async function fixture(id: string) {
  const agent = audit.definition;
  await reserve(id, agent.id, agent.name, agent.version, { domains: ["example.invalid"] }, 2);
  await claim(id, "worker");
  await saveEvent(id, { id: "discovery-0", title: "Inventory", data: { output: [] } });
  await saveEvent(id, { id: "one", parent: "run", title: "Saved", data: { output: "verdict" } });
}

test("resume keeps one id, one set of results and an append-only history", async () => {
  const id = "stopped";
  await fixture(id);
  assert.equal(canResume((await readRun(id))!, audit), false);
  await settle(id, "failed", undefined, "Timed out");
  const original = (await readRun(id))!;
  const before = await events(id);
  assert.equal(canResume(original, audit), true);
  assert.equal(canResume({ ...original, version: "older" }, audit), false);
  assert.equal(canResume({ ...original, status: "completed" }, audit), false);
  assert.equal(canResume({ ...original, done: 0 }, audit), false);
  const claims = await Promise.all(["a", "b"].map(wid => claimResume(id, wid, "worker")));
  assert.equal(claims.filter(Boolean).length, 1);
  const resumed = (await readRun(id))!;
  assert.equal(resumed.done, 1);
  assert.equal(resumed.total, 2);
  assert.equal(resumed.createdAt, original.createdAt);
  assert.equal(resumed.status, "running");
  assert.equal(resumed.error, undefined);
  assert.equal((await listRuns()).length, 1);
  const history = await historyEvents((await resolveRun(id))!);
  assert.deepEqual(history.filter(e => !e.id.startsWith("resume-")), before);
  assert.equal(history.filter(e => e.id.startsWith("resume-")).length, 1);
  await settle(id, "cancelled");
  assert.equal(await claimResume(id, "late", "worker"), false);
  assert.equal(canResume((await readRun(id))!, audit), true);
});

test("old bookmarks and their continuation share one history without duplicating saved output", async () => {
  await fixture("first");
  const receipt = { id: "page/receipt", parent: "page", title: "Check page" };
  await saveEvent("first", { ...receipt, data: { observationId: "receipt", statusCode: 404 } });
  await saveEvent("first", { id: "error", title: "Failure", data: { error: "Interrupted" } });
  await settle("first", "failed");
  await fixture("next");
  await saveEvent("next", { ...receipt, data: { observationId: "receipt", statusCode: 200 } });
  await saveEvent("next", { id: "two", parent: "run", title: "Another result" });
  await settle("next", "completed", { count: 2 });
  await sql("INSERT INTO melon_resumptions(source,continuation) VALUES ($1,$2)", ["first", "next"]);
  const list = await listRuns();
  assert.equal(list.some(r => r.id === "next"), false);
  assert.equal(list.find(r => r.id === "first")?.status, "completed");
  const original = (await resolveRun("first"))!;
  const alias = (await resolveRun("next"))!;
  assert.deepEqual(original, alias);
  assert.equal(alias.originalId, "first");
  assert.equal(original.run.done, 2);
  const history = await historyEvents(alias);
  assert.equal(history.filter(e => e.id === "one").length, 1);
  assert.equal(history.filter(e => e.id.startsWith("resume-")).length, 1);
  assert.ok(history.some(e => e.id === "error"));
  assert.deepEqual(history.filter(e => e.parent === "page").map(e => e.id), ["page/receipt", "continued/page/receipt"]);
});

test("a legacy activity root is translated only for the registered version without changing history", async () => {
  const id = "legacy-report";
  await reserve(id, audit.definition.id, "Audit", "1.0.0", {}, 1);
  await claim(id, "worker");
  await saveEvent(id, { id: "result", title: "Result", parent: "audit" });
  await settle(id, "completed", {});
  const history = (await resolveRun(id))!;
  assert.equal(history.run.done, 1);
  assert.equal((await historyEvents(history)).find(e => e.id === "result")?.parent, "run");
  assert.equal((await events(id)).find(e => e.id === "result")?.parent, "audit");
});
