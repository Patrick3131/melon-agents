import test from "node:test";
import assert from "node:assert/strict";
import { ad, memory, runtime, watch } from "./fixture";
import { check } from "../agent/lib/check";
import { store } from "../agent/lib/store";
import { discovery } from "../agent/lib/discovery";

test("abort between calls resumes from saved continuation and fences concurrent workers", async () => {
  const db = store(memory(), "test");
  const s = await db.change((s) => {
    s.watches = [watch];
  });
  const controller = new AbortController();
  const calls: (string | undefined)[] = [];
  const rt = runtime(async (_w, _country, cursor) => {
    calls.push(cursor);
    await assert.rejects(
      db.job(async () => {}),
      /progress/,
    );
    if (!cursor) controller.abort();
    return { ads: [ad], receipt: "a", cursor: cursor ? undefined : "next" };
  });
  const run = { runtime: rt, id: "scheduled-123" };
  await assert.rejects(check(db, s, () => true, controller.signal, run));
  const recovered = await check(db, s, () => true, new AbortController().signal, run);
  assert.deepEqual(calls, [undefined, "next"]);
  assert.equal(recovered.ads.length, 1);
  assert.equal(recovered.coverage[0].status, "complete");
});

test("persistent failure alerts once, manual retry stays scoped and baselines", async () => {
  const db = store(memory(), "test");
  const s = await db.change((s) => {
    s.watches = [watch, { platform: "linkedin", kind: "keyword", value: "CRM" }];
  });
  const signal = new AbortController().signal;
  const rt = runtime(async (w) => {
    if (w.kind === "page") throw Object.assign(Error(), { serverCode: "invalid_selector" });
    return { ads: [], receipt: "a" };
  });
  for (const count of [1, 0]) {
    const run = await check(db, s, () => true, signal, { runtime: rt });
    assert.equal(run.alerts.length, count);
    assert.equal(run.coverage[0].issue, "invalid_selector");
  }
  const retried = await check(db, s, () => true, signal, {
    retry: "meta:page:42",
    runtime: runtime(async () => ({ ads: [ad], receipt: "b" })),
  });
  assert.equal(retried.calls, 1);
  assert.equal(retried.changes.length, 0);
  assert.equal(retried.coverage[0].status, "complete");
  await assert.rejects(
    check(db, s, () => false, signal, { runtime: rt }),
    /revoked/,
  );
});

test("normalize stable destinations and card copy, reject wrong advertiser", async () => {
  const row = {
    archive_id: "7",
    page_id: "42",
    page_name: "Beacon",
    headline: "Hello   world",
    landing_url: "https://example.com/start?plan=pro&utm_content=1&fbclid=xyz",
    cards: [{ body: "$25", landing_url: "https://example.com/signup" }],
  };
  const api = discovery(new AbortController().signal, async () => ({
    provider: "meta_ad_library",
    country: "US",
    mode: "page",
    query: "42",
    active_only: true,
    ads: [row],
    pages: [{ ads: 1, returned: 1 }],
    partial: false,
    truncated: false,
    truncation: [],
    complete: true,
    id: "a",
    resolved_page: null,
    failed_pages: [],
    timings: { queue_ms: 0, upstream_ms: 0, total_ms: 0 },
  }));
  const page = await api.search(watch, "US");
  assert.deepEqual(page.ads[0].fields, {
    headline: "Hello world",
    destination: "https://example.com/start?plan=pro",
    "card 0 body": "$25",
    "card 0 destination": "https://example.com/signup",
  });
  row.page_id = "43";
  await assert.rejects(api.search(watch, "US"), /mismatch/);
});

test("the first history read works on an empty installation", async () => {
  assert.deepEqual(await store(memory(), "empty").history(0), []);
});

test("an aborted request stays queued instead of becoming a failed watch", async () => {
  const db = store(memory(), "test");
  const s = await db.change((s) => {
    s.watches = [watch];
  });
  const controller = new AbortController();
  const interrupted = runtime(async () => {
    controller.abort();
    throw Error("cancelled");
  });
  await assert.rejects(check(db, s, () => true, controller.signal, { runtime: interrupted }));
  const recovered = await check(db, s, () => true, new AbortController().signal, {
    runtime: runtime(async () => ({ ads: [ad], receipt: "a" })),
  });
  assert.equal(recovered.ads.length, 1);
  assert.equal(recovered.alerts.length, 0);
});

test("failed continuations preserve page one, report partial coverage and allow recovery", async () => {
  const db = store(memory(), "partial");
  const s = await db.change((s) => {
    s.watches = [watch];
  });
  const signal = new AbortController().signal;
  const rt = runtime(async (_, __, cursor) => {
    if (cursor)
      throw { status: 502, serverCode: "ad_library_upstream", stage: "pagination", reason: "shape" };
    return { ads: [ad], receipt: "r", cursor: "second", reportedTotal: 2 };
  });
  for (const alerts of [1, 0]) {
    const run = await check(db, s, () => true, signal, { runtime: rt });
    assert.equal(run.calls, 2);
    assert.equal(run.alerts.length, alerts);
    assert.equal(run.ads.length, 1);
    assert.equal(run.coverage[0].status, "partial");
    assert.equal(run.coverage[0].reportedTotal, 2);
    assert.match(run.coverage[0].issue!, /pagination shape/);
    assert.equal(run.coverage[0].lastGood, undefined);
  }
  const recovered = await check(db, s, () => true, signal, {
    retry: "meta:page:42",
    runtime: runtime(async () => ({ ads: [ad], receipt: "good" })),
  });
  assert.equal(recovered.changes.length, 0);
  assert.equal(recovered.coverage[0].status, "complete");
  await db.job(async (job) => assert.deepEqual(job.history.failures, []));
});

test("explicit refresh and expired recovery restart page one after interruption", async (t) => {
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  for (const fresh of [true, false]) {
    const db = store(memory(), "abort");
    const s = await db.change((s) => {
      s.watches = [watch];
    });
    const ctrl = new AbortController();
    const stable = runtime(async (_, __, cursor) => {
      assert.equal(cursor, undefined);
      return { ads: [ad], receipt: "good" };
    });
    const signal = new AbortController().signal;
    await check(db, s, () => true, signal, { runtime: stable });
    await assert.rejects(
      check(db, s, () => true, ctrl.signal, {
        runtime: runtime(async () => {
          ctrl.abort();
          return { ads: [{ ...ad, fields: { headline: "interrupted" } }], receipt: "old", cursor: "second" };
        }),
      }),
    );
    if (!fresh) now += 16 * 60_000;
    const run = await check(db, s, () => true, signal, { runtime: stable, fresh });
    assert.deepEqual(run.coverage[0].ids, ["good"]);
    assert.deepEqual(run.changes, []);
  }
});
