import assert from "node:assert/strict";
import { test, after } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import audit from "@melon/ad-destination-audit/definition";
import { z } from "zod";
import { defineAgent, redact } from "@melon/agent-contract";

const dir = mkdtempSync(join(tmpdir(), "melon-run-"));
process.env.WORKFLOW_LOCAL_DATA_DIR = dir;
process.env.MELON_WORLD = "local";
const { makeCatalog } = await import("../../apps/backend/src/catalog");
after(() => rmSync(dir, { recursive: true, force: true }));

test("catalog follows enabled definitions and rejects duplicate IDs", () => {
  assert.equal(makeCatalog([audit]).get(audit.definition.id), audit);
  assert.throws(() => makeCatalog([audit, audit]));
});
test("nested credentials and signed URLs are redacted", () => {
  assert.deepEqual(
    redact({
      headers: { Authorization: "Bearer sample" },
      url: "https://a.example/x?token=secret",
    }),
    {
      headers: { Authorization: "[redacted]" },
      url: "https://a.example/x?token=%5Bredacted%5D",
    },
  );
});
test("chat launch checks catch private links inside a message without rewriting public links", () => {
  const clean = "Review https://example.com/product?id=1 and https://example.com/creator";
  assert.equal(redact(clean), clean);
  const question = clean + "\nOffer https://user:pass@brand.example/brief?token=private&signature=signed";
  assert.deepEqual(redact({ question }), {
    question: clean + "\nOffer https://brand.example/brief?token=%5Bredacted%5D&signature=%5Bredacted%5D",
  });
});
test("repeated launches, step replay and late completion preserve one run and terminal state", async () => {
  const { reserve, readRun, claim, settle, saveEvent, savedOutput, events } =
    await import("../../apps/backend/src/store");
  const launch = () => reserve("fixture", "audit", "Audit", "1", { x: 1 }, 1);
  await Promise.all([launch(), launch()]);
  await assert.rejects(reserve("fixture", "audit", "Audit", "1", { x: 2 }, 1));
  assert.equal(await claim("fixture", "first"), true);
  assert.equal(await claim("fixture", "duplicate"), false);
  const event = {
    id: "item",
    title: "Step",
    parent: "run",
    data: { token: "private", output: "first observation" },
  };
  await saveEvent("fixture", event);
  await saveEvent("fixture", event);
  assert.equal((await events("fixture")).length, 1);
  assert.equal(
    (await savedOutput("fixture", "item"))?.output,
    "first observation",
  );
  assert.equal((await readRun("fixture"))?.done, 1);
  await settle("fixture", "cancelled");
  await settle("fixture", "completed", {});
  assert.equal((await readRun("fixture"))?.status, "cancelled");
});

test("a discovered run retains its expanded total and image evidence across completion", async () => {
  const { reserve, claim, setRunTotal, readRun, saveScreenshot, readScreenshot, settle } =
    await import("../../apps/backend/src/store");
  const id = "evidence-fixture";
  await reserve(id, "ad-destination-audit", "Ad audit", "1", { domains: ["example.org"] }, 1);
  await claim(id, "workflow-evidence");
  await setRunTotal(id, 4);
  const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";
  const url = await saveScreenshot(id, "confirmation", png);
  assert.match(url, /^\/api\/runs\/evidence-fixture\/evidence\/[a-f0-9]{64}$/);
  const imageId = url.split("/").at(-1)!;
  assert.equal(await saveScreenshot(id, "confirmation", png), url);
  const secondPng = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR42mP4DwABAQEAG7buVgAAAABJRU5ErkJggg==";
  assert.notEqual(await saveScreenshot(id, "confirmation", secondPng), url);
  await assert.rejects(saveScreenshot(id, "invalid", "cGxhaW4gdGV4dA=="));
  await settle(id, "completed", {});
  await setRunTotal(id, 8);
  assert.equal((await readRun(id))?.total, 4);
  const image = await readScreenshot(id, imageId);
  assert.equal(image?.type, "image/png");
  assert.equal(image?.bytes.toString("base64"), png);
  assert.equal(await readScreenshot("another-run", imageId), undefined);
});

test("a rejected launch fails only an unclaimed reservation", async () => {
  const { reserve, claim, failLaunch, readRun } = await import("../../apps/backend/src/store");
  await reserve("rejected-launch", "audit", "Audit", "1", {}, 1);
  await failLaunch("rejected-launch");
  assert.equal((await readRun("rejected-launch"))?.status, "failed");
  await reserve("accepted-launch", "audit", "Audit", "1", {}, 1);
  await claim("accepted-launch", "workflow-id");
  await failLaunch("accepted-launch");
  assert.equal((await readRun("accepted-launch"))?.status, "running");
});

test("page evidence is reused within a running audit and released on completion", async () => {
  const { reserve, claim, inspectPage, settle } = await import("../../apps/backend/src/store");
  const id = "page-cache";
  await reserve(id, "audit", "Audit", "1", {}, 1);
  await claim(id, "workflow");
  let reads = 0;
  const fetch = async () => ({ fresh: true, navigationSucceeded: true, number: ++reads });
  await inspectPage(id, "one", fetch);
  await inspectPage(id, "one", fetch);
  await inspectPage(id, "two", fetch);
  assert.equal(reads, 2);
  await settle(id, "completed", {});
  await inspectPage(id, "one", fetch);
  assert.equal(reads, 3);
});

test("concurrent page requests share one fetch and recover after errors", async () => {
  const { inspectPage } = await import("../../apps/backend/src/store");
  let reads = 0;
  const fetch = async () => { reads++; throw new Error("offline"); };
  const failed = await Promise.allSettled([inspectPage("shared", "url", fetch), inspectPage("shared", "url", fetch)]);
  assert.deepEqual(failed.map(r => r.status), ["rejected", "rejected"]);
  assert.equal(reads, 1);
  assert.equal(await inspectPage("shared", "url", async () => ++reads), 2);
});

test("progress excludes setup and separates completed, failed and running work", async () => {
  const { reserve, claim, saveEvent, readRun, progressFor } = await import("../../apps/backend/src/store");
  const id = "progress";
  await reserve(id, "audit", "Audit", "1", {}, 5);
  await claim(id, "workflow");
  await saveEvent(id, { id: "run", title: "Old run", data: { setupLabels: ["Setup"] } });
  const spec = { unit: "pages", help: "Test", setupCount: 1 };
  assert.equal((await progressFor((await readRun(id))!, spec)).discovering, true);
  await saveEvent(id, { id: "discovery-0", title: "Discovery" });
  for (const [index, title] of ["Setup", "Page", "Review failed: Page"].entries())
    await saveEvent(id, { id: String(index).padStart(6,"0"), parent: "run", title });
  await saveEvent(id, { id: "000003/start", title: "Processing", parent: "000003" });
  assert.deepEqual(await progressFor((await readRun(id))!, spec), {
    unit: "pages", help: "Test", total: 4, completed: 1, failed: 1, running: 1, discovering: false,
  });
});

test("single agents accept instructions or custom execution without batch hooks", async () => {
  const spec = { meta: { id: "example", name: "Example", description: "Test", version: "1" },
    input: z.string(), example: "hello", output: z.object({ answer: z.string() }) };
  const simple = defineAgent({ ...spec, meta: { ...spec.meta, instructions: "Reply" } });
  assert.deepEqual(simple.prepare("hello"), [{ label: "Example", input: "hello" }]);
  const answer = await simple.run("hello", { report: async () => {},
    assessWithTools: async request => { assert.equal(request.instructions, "Reply"); return { answer: "ok" }; } });
  assert.deepEqual(simple.finish([answer]), { answer: "ok" });
  assert.throws(() => simple.finish([]), /one result/);
  const custom = defineAgent({ ...spec, run: async input => ({ answer: input }) });
  assert.deepEqual(await custom.run("hello"), { answer: "hello" });
  await assert.rejects(custom.run(null));
  assert.throws(() => defineAgent({ ...spec, prepare: () => [] }), /both prepare and finish/);
});

test("the historical version stays on its original execution path", async () => {
  const {recordedAgent} = await import("../../apps/backend/src/catalog");
  const current = recordedAgent("ad-destination-audit","3.0.0");
  const prior = recordedAgent("ad-destination-audit","2.1.0");
  assert.ok(current?.coordinate);
  assert.ok(prior?.run);
  assert.equal(prior.coordinate,undefined);
  assert.equal(prior.definition.version,"2.1.0");
  assert.equal(recordedAgent("ad-destination-audit","1.2.3"),undefined);
});

test("actor traces and private checkpoints never count as completed tasks",async()=>{
  const {reserve,claim,saveEvent,readRun,events,progressFor}=await import("../../apps/backend/src/store");
  const run="actor-count";
  await reserve(run,"minutes","Minutes","1",{},1);
  await claim(run,"fixture");
  for (const parent of ["actor-lead","actor-summary","checkpoint"]) {
    await saveEvent(run,{id:parent+"/end",parent,title:"Completed",data:{output:"Summary"}});
  }
  const result=(await readRun(run))!;
  assert.equal(result.done,0);
  assert.equal((await events(run)).length,2);
  assert.equal((await progressFor(result,{unit:"notes",help:"",setupCount:0})).running,0);
});

test("progress uses recorded phases and outcomes even when titles suggest the opposite", async () => {
  const { reserve, claim, saveEvent, readRun, progressFor, reviewRecords } = await import("../../apps/backend/src/store");
  const id = "localized-progress";
  await reserve(id, "sample", "Sample", "1", {}, 3);
  await claim(id, "workflow");
  await saveEvent(id, { id: "discovery-0", title: "Vorbereitung" });
  for (const [key, title, phase, status] of [
    ["one", "Preamble", "prepare", "completed"],
    ["two", "Review failed: title supplied by a user", "run", "completed"],
    ["three", "Fehler", "run", "failed"],
  ]) {
    await saveEvent(id, { id: key, parent: "run", title, data: { kind: "item", status, phase, input: key, output: key } });
  }
  const spec = { unit: "records", help: "", setupCount: 1 };
  assert.deepEqual(await progressFor((await readRun(id))!, spec), {
    unit: "records", help: "", total: 2, completed: 1, failed: 1, running: 0, discovering: false,
  });
  const { outputs } = await reviewRecords(id);
  assert.equal(outputs.get("two")?.failed, false);
  assert.equal(outputs.get("three")?.failed, true);
});
