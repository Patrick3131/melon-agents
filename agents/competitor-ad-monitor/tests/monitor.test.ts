import { temporaryBrief } from "./fixture";
import { test } from "node:test";
import assert from "node:assert/strict";
import { store } from "../agent/lib/store";
import { check } from "../agent/lib/check";
import { service, installationDB } from "../host/service";
import { tick } from "../host/clock";
import { ad, memory, operator, runtime, watch } from "./fixture";
import type { Session } from "../agent/extension";
import type { Watch } from "../agent/lib/capabilities";

Object.assign(process.env, {
  DISCOVERY_BASE_URL: "https://example.com",
  ADWATCH_SLACK_TEAM: "T11",
  ADWATCH_SLACK_CHANNELS: "C11",
  ADWATCH_SLACK_NOTIFY_CHANNEL: "C11",
  ADWATCH_SLACK_BOT_TOKEN: "fixture",
  ADWATCH_SLACK_SIGNING_SECRET: "fixture",
});
const signal = new AbortController().signal;

test("authorizations, resolution, stale writes, undo and isolated digest", async (t) => {
  const sql = memory(),
    host = service(
      sql,
      runtime(async () => ({ ads: [ad], receipt: "a" })),
      temporaryBrief(t),
    );
  await host.manage(
    operator,
    { action: "edit", country: "US", add: [{ platform: "meta", company: "beacon.example" }] },
    signal,
  );
  await assert.rejects(
    host.manage(operator, { action: "edit", remove: ["meta:page:42"], revision: 0 }, signal),
    /current settings/,
  );
  const initial = (await host.focus(operator)) as { revision: string };
  const saved = await host.focus(operator, "agencies", initial.revision);
  await assert.rejects(host.focus(operator, "stale", initial.revision));
  const result = (await host.manage(operator, { action: "check" }, signal)) as { id: string };
  const digest = {
    auth: {
      current: {
        authenticator: "adwatch-digest",
        attributes: { team_id: "T11", channel_id: "C11", melonMount: "adwatch", run: result.id },
      },
    },
  } as unknown as Session;
  assert.deepEqual(await host.focus(digest), saved);
  await assert.rejects(host.focus(digest, "oops", initial.revision));
  await assert.rejects(host.manage(digest, { action: "check" }, signal));
  await assert.rejects(host.results(digest, { run: "other" }));
  await assert.rejects(host.results(digest, { section: "history" }));
  assert.equal(((await host.results(digest, {})) as { id: string }).id, result.id);
  await host.manage(operator, { action: "undo", revision: 1 }, signal);
  assert.deepEqual((await installationDB(sql).settings()).watches, []);
  assert.equal(await store(sql, "other").run(result.id), undefined);
});

test("incomplete evidence, price reversal, duplicate IDs and a fresh country baseline", async () => {
  const db = store(memory(), "test");
  const s = await db.change((s) => {
    s.watches = [watch];
  });
  for (const [text, expected] of [
    ["$40", 0],
    ["", 0],
    ["$40", 0],
    ["$45", 1],
    ["$40", 1],
  ] as const) {
    const row = { ...ad, fields: text ? { headline: text } : ad.fields };
    const run = await check(db, s, () => true, signal, {
      runtime: runtime(async () => ({ ads: text ? [row, row] : [], receipt: "a", gap: "sampled" })),
    });
    assert.equal(run.changes.length, expected);
    assert.equal(run.coverage[0].status, "sampled");
  }
  const changed = await db.change((s) => {
    s.country = "DE";
  });
  const run = await check(db, changed, () => true, signal, {
    runtime: runtime(async () => ({ ads: [ad], receipt: "b" })),
  });
  assert.equal(run.changes.length, 0);
});

test("first pass before continuations, 32-call ceiling, keyword candidates separate", async () => {
  const db = store(memory(), "test");
  const pages = Array.from({ length: 15 }, (_, i): Watch => ({ ...watch, value: String(i) }));
  const s = await db.change((s) => {
    s.watches = [...pages, { platform: "meta", kind: "keyword", value: "Beacon" }];
  });
  const calls: string[] = [];
  const rt = runtime(async (w, c, cursor) => {
    calls.push(w.value);
    return {
      ads: [{ ...ad, owner: w.kind === "keyword" ? "99" : w.value }],
      receipt: c,
      cursor: cursor ? "b" : "a",
    };
  });
  const result = await check(db, s, () => true, signal, { runtime: rt });
  assert.equal(calls[15], "Beacon");
  assert.equal(calls.length, 32);
  assert.equal(result.candidates.length, 1);
  assert.equal(result.ads.length, 15);
  assert.ok(result.coverage.every((c) => c.status === "sampled"));
});

test("scheduled outage preserves saved runs, advances cadence and retries delivery without collecting again", async (t) => {
  const sql = memory(),
    db = installationDB(sql);
  let calls = 0;
  const rt = runtime(async () => ({ ads: [{ ...ad, fields: { headline: String(++calls) } }], receipt: "r" }));
  const host = service(sql, rt);
  await db.change((s) => {
    s.watches = [watch];
  });
  await host.schedule(operator, {
    action: "create",
    target: "check",
    expression: { type: "cron", cron: "0 9 * * *", timezone: "Europe/Berlin" },
  });
  const sent: string[] = [];
  for (let i = 1; i <= 3; i++) {
    await db.change((s) => {
      s.schedule!.next = i;
    });
    const attempt = tick(
      sql,
      async () => {
        throw Error("offline");
      },
      rt,
    );
    if (i === 1) await attempt;
    else await assert.rejects(attempt, /offline/);
    assert.ok((await db.settings()).schedule!.next! > Date.now());
  }
  const later = Date.now() + 61_000;
  t.mock.method(Date, "now", () => later);
  for (let i = 0; i < 3; i++)
    await tick(
      sql,
      async (_team, _channel, id) => {
        sent.push(id);
      },
      rt,
    );
  assert.equal(calls, 3);
  assert.deepEqual(sent.sort(), ["scheduled-2", "scheduled-3"]);
});

test("overlapping clock ticks share one collector and pause prevents later delivery", async () => {
  const sql = memory(),
    db = installationDB(sql);
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let calls = 0;
  const rt = runtime(async () => {
    calls++;
    started.resolve();
    await release.promise;
    return { ads: [ad], receipt: "a" };
  });
  await db.change((s) => {
    s.watches = [watch];
    s.destination = "C11";
    s.schedule = { next: 1, timezone: "UTC", cron: "0 9 * * *" };
  });
  const send = async () => {
    throw Error("unexpected handoff");
  };
  const first = tick(sql, send, rt);
  await started.promise;
  await tick(sql, send, rt);
  release.resolve();
  await first;
  assert.equal(calls, 1);
  await db.change((s) => {
    s.schedule!.next = null;
  });
  await db.add("pending:paused", { notify: "C11", run: "paused", attempts: 0 });
  await tick(sql, send, rt);
  assert.equal(calls, 1);
});

import { prepare, briefSource } from "../host/eve/brief";
import { monitorStatus, results } from "../host/results";
test("brief migration keeps the original, refuses divergent drafts and never replays over a cleared brief", async (t) => {
  const db = installationDB(memory());
  await db.init();
  await db.add("focus", { body: "Original", revision: 4 });
  const files = temporaryBrief(t)(() => {});
  await files.initialize({ "brief.md": "Different" });
  await assert.rejects(prepare(db, files), /Reconcile/);
  const draft = await files.read("brief.md");
  assert.equal(draft.body, "Different");
  const imported = await files.save({ path: "brief.md", body: "Original", parent: draft.revision });
  await prepare(db, files);
  await files.save({ path: "brief.md", body: "", parent: imported.revision });
  await prepare(db, files);
  assert.equal((await files.read("brief.md")).body, "");
  assert.deepEqual(await db.get("focus"), { body: "Original", revision: 4, migrated: true });
  assert.equal(briefSource.access({ kind: "dashboard", mode: "private" }), null);
  assert.equal(
    briefSource.access({ kind: "agent", author: "x", audience: "x", session: { ...operator, id: "s" } }),
    null,
  );
});
test("a legacy team brief is copied once and revisions are shared across readers", async (t) => {
  const sql = memory();
  const db = installationDB(sql);
  await db.init();
  await db.add("focus", { body: "Original", revision: 4 });
  const open = temporaryBrief(t);
  const host = service(sql, undefined, open);
  const f = (await host.focus(operator)) as { body: string; revision: string };
  assert.equal(f.body, "Original");
  assert.match(f.revision, /^[a-f0-9]{64}$/);
  await assert.rejects(host.focus(operator, "X".repeat(4001), f.revision));
  await host.focus(operator, "New", f.revision);
  await assert.rejects(host.focus(operator, "Stale", f.revision));
  assert.equal((await open(() => {}).read("brief.md")).body, "New");
});
test("checks project existing settings without advancing the clock", async () => {
  const sql = memory(),
    db = installationDB(sql);
  assert.deepEqual((await monitorStatus(sql)).schedules, []);
  assert.ok((await results(sql)).every((t) => !t.rows.length));
  await db.change((s) => {
    s.schedule = { cron: "0 9 * * *", timezone: "UTC", next: 123456 };
  });
  assert.equal((await monitorStatus(sql)).schedules?.[0].state, "blocked");
  await db.change((s) => {
    s.destination = "C11";
    s.watches = [watch];
  });
  const before = await db.settings();
  assert.equal((await monitorStatus(sql)).schedules?.[0].state, "active");
  assert.equal((await results(sql))[0].rows[0][0], watch.name);
  assert.deepEqual(await db.settings(), before);
  await db.change((s) => {
    s.schedule!.next = null;
  });
  assert.equal((await monitorStatus(sql)).schedules?.[0].state, "paused");
});

test("one undeliverable digest yields to newer reports and stops after six attempts", async (t) => {
  const sql = memory(),
    db = installationDB(sql);
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  await db.change((s) => {
    s.watches = [watch];
    s.destination = "C11";
    s.schedule = { cron: "0 9 * * *", timezone: "UTC", next: now + 86_400_000 };
  });
  const sent: string[] = [];
  const attempt = () =>
    tick(sql, async (_, __, run) => {
      sent.push(run);
      if (run === "old") throw Error("offline");
    });
  await db.add("pending:old", { notify: "C11", run: "old", attempts: 0 });
  await assert.rejects(attempt, /offline/);
  await db.add("pending:new", { notify: "C11", run: "new", attempts: 0 });
  await attempt();
  assert.deepEqual(sent, ["old", "new"]);
  for (let n = 0; n < 5; n++) {
    await attempt();
    now += 60_000 * 2 ** n;
    await assert.rejects(attempt, /offline/);
  }
  now += 3_600_000;
  await attempt();
  assert.equal(sent.length, 7);
  assert.equal((await db.get<{ failed: boolean }>("pending:old"))?.failed, true);
  assert.deepEqual(await db.pending(), []);
});
