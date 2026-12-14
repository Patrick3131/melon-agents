import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, test } from "node:test";
import { PermanentError, type Agent, type WorkHost } from "@melon/agent-contract";

const dir = mkdtempSync(join(tmpdir(), "melon-coordination-"));
process.env.WORKFLOW_LOCAL_DATA_DIR = dir;
process.env.MELON_WORLD = "local";
const { catalog } = await import("../src/catalog");
after(() => rmSync(dir, { recursive: true, force: true }));
// Simulate the original owner table in an existing local installation.
const legacy = new DatabaseSync(join(dir, "workbench.sqlite"));
legacy.exec(`CREATE TABLE melon_coordination (run_id TEXT PRIMARY KEY, cycle INTEGER NOT NULL,
  attempt INTEGER NOT NULL, state TEXT NOT NULL);
  INSERT INTO melon_coordination VALUES ('replacement', 2, 4, 'failed')`);
legacy.close();
const { coordinateWork, recoverInterrupted } = await import("../src/runs/coordinate");
const { reserve, claim, claimResume, events, readRun, saveEvent, setRunTotal, settle, sql } = await import("../src/store");

const seeds = [{ label: "Index", input: {}, expand: true }];
const queue = ["One", "Two"].map(label => ({ label, input: { label } }));
function signal() {
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  return { wait, release };
}
async function fixture(id: string, coordinate: NonNullable<Agent["coordinate"]>) {
  let expansions = 0;
  catalog.set(id, {
    definition: {
      id, version: "1", name: id, description: "", inputSchema: {}, outputSchema: {}, example: {},
    },
    prepare: () => seeds,
    validate: () => ({}),
    itemKey: value => (value as { label: string }).label,
    expand: async () => { expansions++; return queue; },
    coordinate,
    run: async input => input,
    finish: results => results,
  });
  await reserve(id, id, id, "1", {}, seeds.length);
  await claim(id, "workflow");
  return {
    expansions: () => expansions,
    deliver: (attempt: number, cycle = 0, workflowId = "workflow") =>
      coordinateWork(id, id, "1", seeds, { workflowId, cycle, attempt }),
  };
}

test("overlapping deliveries and a fresh step reuse discovery and fence stale workers", async () => {
  const id = "replacement";
  const ready = Array.from({ length: 4 }, signal);
  const stop = signal();
  const workers: WorkHost[] = [];
  const { deliver, expansions } = await fixture(id, async (_, host) => {
    workers.push(host);
    const [one, two] = await host.discover();
    const context = host.scope("actor-lead");
    if (workers.length === 1) {
      await host.commit(one, { label: "One", verdict: "first" });
      await context.inspectPage!("record", async () => {
        ready[0].release();
        await stop.wait;
        return { fresh: true, navigationSucceeded: true, text: "obsolete" };
      });
    } else {
      assert.deepEqual(await host.restored(one), { label: "One", verdict: "first" });
      if (workers.length === 5) {
        assert.equal(await host.restored(two), undefined);
        assert.deepEqual(await context.inspectPage!("record", async () => "new"), "new");
        await host.commit(two, { label: "Two", verdict: "last" });
        return;
      }
      ready[workers.length - 1].release();
      await stop.wait;
    }
    // Work started just before a replacement can still resolve afterwards.
    await context.report("late", "Obsolete", {});
    await host.checkpoint!("stale", true);
    await assert.rejects(host.commit(two, two.input), /stopped/);
  });
  const interrupted = [];
  for (const [index, gate] of ready.entries()) {
    interrupted.push(deliver(index + 1));
    await gate.wait;
    if (index) assert.equal(await workers[index - 1].scope("lead").isActive!(), false);
    assert.equal(await workers[index].scope("lead").isActive!(), true);
  }
  assert.equal(await deliver(2), null);
  const stale = { workflowId: "workflow", cycle: 0, attempt: 1 };
  await setRunTotal(id, 999, stale);
  await settle(id, "failed", undefined, "Obsolete", stale);
  assert.equal((await readRun(id))!.total, queue.length);
  assert.equal(await recoverInterrupted(id, 0, 0, "workflow"), 1);
  assert.equal(await recoverInterrupted(id, 0, 0, "workflow"), 1); // redelivered recovery
  assert.equal(await workers[3].scope("lead").isActive!(), false);
  stop.release();
  assert.deepEqual(await Promise.all(interrupted), [null, null, null, null]);
  assert.deepEqual(await deliver(1, 1), queue);
  assert.equal(expansions(), 1);
  assert.equal((await readRun(id))!.done, 2);
  assert.equal(await deliver(5), null);
  assert.equal(await recoverInterrupted(id, 0, 0, "workflow"), null);
  assert.equal((await events(id)).filter(e => e.id.startsWith("recovery-")).length, 1);
  assert.deepEqual(await sql("SELECT id FROM melon_activity WHERE parent='checkpoint' OR title='Obsolete'"), []);
});

test("a cycle without new results and a cancelled run cannot restart", async () => {
  const id = "stalled";
  const gate = signal(), stop = signal();
  const { deliver } = await fixture(id, async (_, host) => {
    const [one] = await host.discover();
    await host.commit(one, one.input);
    gate.release();
    await stop.wait;
  });
  const pending = deliver(4);
  await gate.wait;
  assert.equal(await recoverInterrupted(id, 0, 1, "workflow"), null);
  await settle(id, "cancelled");
  assert.equal(await recoverInterrupted(id, 0, 0, "workflow"), null);
  assert.equal(await deliver(5), null);
  stop.release();
  assert.equal(await pending, null);
  assert.equal((await readRun(id))!.status, "cancelled");
});

test("application errors cannot obtain a fresh step even after a commit", async () => {
  for (const error of [new Error("temporary"), new PermanentError("permanent")]) {
    const id = error.message;
    const { deliver } = await fixture(id, async (_, host) => {
      const [one] = await host.discover();
      await host.commit(one, one.input);
      throw error;
    });
    await assert.rejects(deliver(4), { message: error.message });
    assert.equal(await recoverInterrupted(id, 0, 0, "workflow"), null);
  }
});

test("manual resume keeps one history, fences previous workflows and can resume again", async () => {
  const id = "same-run";
  const workers: WorkHost[] = [];
  const { deliver, expansions } = await fixture(id, async (_, host) => {
    workers.push(host);
    const [one, two] = await host.discover();
    if (workers.length === 1) await host.commit(one, one.input);
    else assert.deepEqual(await host.restored(one), one.input);
    if (workers.length === 3) await host.commit(two, two.input);
    await host.scope("actor-lead").report("end", "Session ended", { kind: "actor-end" });
  });
  await deliver(1);
  await saveEvent(id, { id: "error", title: "Agent execution", data: { error: "first" } });
  await settle(id, "failed", { partial: true }, "first");
  const initial = (await readRun(id))!;
  const original = await events(id);
  assert.equal(await claimResume(id, "bad", "out-of-date"), false);
  assert.equal(await claimResume(id, "workflow", "workflow"), false);
  const candidates = ["second", "duplicate"];
  const claims = await Promise.all(candidates.map(wid => claimResume(id, wid, "workflow")));
  assert.equal(claims.filter(Boolean).length, 1);
  const next = candidates[claims.indexOf(true)];
  assert.equal(await claimResume(id, next, "workflow"), false);
  assert.equal(await claimResume(id, next, "workflow", true), true);
  const resumed = (await readRun(id))!;
  assert.equal(resumed.status, "running");
  assert.equal(resumed.workflowId, next);
  assert.equal(resumed.createdAt, initial.createdAt);
  assert.equal(resumed.done, 1);
  assert.equal(resumed.result, undefined);
  assert.equal(resumed.error, undefined);
  assert.equal(await workers[0].scope("lead").isActive!(), false);
  assert.deepEqual(await deliver(1, 0, next), queue);
  // The new workflow is on the same cycle and attempt number as the first.
  assert.equal(await workers[0].scope("lead").isActive!(), false);
  assert.equal(await deliver(4), null);
  assert.equal(await recoverInterrupted(id, 0, 0, "workflow"), null);
  await saveEvent(id, { id: "late", title: "Stale failure" }, "workflow");
  await settle(id, "failed", undefined, "late error", "workflow");
  await settle(id, "completed", {}, undefined, "workflow");
  assert.equal((await readRun(id))!.status, "running");
  assert.equal(await claimResume(id, "other", next), false);
  await settle(id, "cancelled");
  assert.equal(await claimResume(id, "late-click", "workflow"), false);
  assert.equal(await claimResume(id, "third", next), true);
  assert.deepEqual(await deliver(1, 0, "third"), queue);
  await settle(id, "completed", { ok: true }, undefined, "third");
  assert.equal(await claimResume(id, "fourth", "third"), false);
  assert.equal(expansions(), 1);
  assert.equal((await readRun(id))!.done, 2);
  const log = await events(id);
  for (const event of original) assert.deepEqual(log.find(e => e.id === event.id), event);
  assert.equal(log.some(e => e.id === "late"), false);
  assert.equal(log.filter(e => e.title === "Session ended").length, 3);
  assert.deepEqual(log.filter(e => e.title === "Run resumed").map(e => e.data),
    [{ kind: "resume" }, { kind: "resume" }]);
});
