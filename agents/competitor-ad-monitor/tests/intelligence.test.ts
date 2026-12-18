import { temporaryBrief } from "./fixture";
import { test } from "node:test";
import assert from "node:assert/strict";
import { service, installationDB } from "../host/service";
import { documentAccess, analystDocuments } from "../host/access";
import { tick } from "../host/clock";
import { ad, watch, memory, runtime, operator } from "./fixture";
import { dataset } from "../agent/lib/dataset";
import { discovery } from "../agent/lib/discovery";
import type { Job } from "../agent/lib/store";
import type { Session } from "../agent/extension";

Object.assign(process.env, {
  DISCOVERY_BASE_URL: "https://example.com",
  ADWATCH_SLACK_TEAM: "T11",
  ADWATCH_SLACK_CHANNELS: "C11",
  ADWATCH_SLACK_NOTIFY_CHANNEL: "C11",
  ADWATCH_SLACK_BOT_TOKEN: "fixture",
  ADWATCH_SLACK_SIGNING_SECRET: "fixture",
});
const signal = new AbortController().signal;
const query = { platform: "meta" as const, country: "US", keyword: "staffing" };

test("fresh paged evidence changes only pacing, never monitoring or alerts", async () => {
  const sql = memory(),
    db = installationDB(sql);
  const rt = runtime(async (_w, country, cursor) => {
    assert.equal(country, "US");
    return { ads: [ad], receipt: "a", cursor: cursor ? undefined : "second" };
  });
  const host = service(sql, rt);
  const before = await db.settings();
  const first = (await host.explore(operator, query, signal)) as { next: typeof query; coverage: string };
  assert.equal(first.coverage, "sampled");
  const second = await host.explore(operator, first.next, signal);
  assert.match(JSON.stringify(second), /complete/);
  assert.deepEqual(await db.settings(), before);
  assert.deepEqual(await db.history(0), []);
  assert.deepEqual(await db.pending(), []);
  assert.equal((await db.get<Job>("collector"))?.last, undefined);
  await assert.rejects(host.explore(operator, { ...query, pageId: "42" }, signal));
  await host.manage(
    operator,
    { action: "edit", add: [{ platform: "meta", company: "beacon.example" }] },
    signal,
  );
  const result = (await host.manage(operator, { action: "check" }, signal)) as { changes: number };
  assert.equal(result.changes, 0);
  const snapshot = await db.get<Job>("collector");
  await host.explore(operator, query, signal);
  const after = await db.get<Job>("collector");
  assert.deepEqual(after?.history, snapshot?.history);
  assert.deepEqual(after?.last, snapshot?.last);
});
test("shared cooldown, bounded retries, budget and cancellation", async () => {
  let calls = 0;
  const sql = memory(),
    db = installationDB(sql),
    waits: number[] = [];
  const rt = runtime(async () => {
    calls++;
    throw { status: 429, serverCode: "rate_limited" };
  });
  rt.pause = async (ms) => {
    waits.push(ms);
  };
  const host = service(sql, rt);
  await assert.rejects(host.explore(operator, query, signal), /rate_limited/);
  assert.equal(calls, 2);
  assert.ok(waits[0] > 50000);
  await db.job(async (job, save) => {
    job.cooldowns = {};
    job.explorationStarts = Array(30).fill(Date.now());
    await save();
  });
  await assert.rejects(host.explore(operator, query, signal), /limit/);
  await assert.rejects(host.explore(operator, query, AbortSignal.abort()), /abort/i);
  assert.equal(calls, 2);
});
test("a busy exploratory request defers due work exactly once", async () => {
  const sql = memory(),
    db = installationDB(sql);
  const entered = Promise.withResolvers<void>(),
    release = Promise.withResolvers<void>();
  let calls = 0;
  const rt = runtime(async () => {
    calls++;
    entered.resolve();
    await release.promise;
    return { ads: [ad], receipt: "r" };
  });
  const host = service(sql, rt);
  await db.change((s) => {
    s.watches = [watch];
    s.destination = "C11";
    s.schedule = { next: 1, timezone: "UTC", cron: "0 9 * * *" };
  });
  const active = host.explore(operator, query, signal);
  await entered.promise;
  await assert.rejects(host.explore(operator, query, signal), /in progress/);
  const due = () => tick(sql, async () => assert.fail("no baseline alert"), rt);
  await due();
  assert.equal((await db.settings()).schedule?.next, 1);
  release.resolve();
  await active;
  await due();
  await due();
  assert.equal(calls, 2);
  assert.equal((await db.history(0)).length, 1);
});
test("exports retain repeat discoveries and query overlap with no duplicate alerts", async () => {
  const sql = memory(),
    db = installationDB(sql);
  const host = service(
    sql,
    runtime(async (w) => ({
      ads: w.kind === "keyword" ? [ad, { ...ad, id: "9", owner: "99", fields: {} }] : [ad],
      receipt: "source",
    })),
  );
  await db.change((s) => {
    s.watches = [
      watch,
      ...["CRM", "agency"].map((value) => ({ platform: "meta" as const, kind: "keyword" as const, value })),
    ];
  });
  const ids: string[] = [];
  for (const n of [1, 0]) {
    const run = (await host.manage(operator, { action: "check" }, signal)) as {
      id: string;
      newKeywordAdvertisers: number;
    };
    assert.equal(run.newKeywordAdvertisers, n);
    ids.push(run.id);
  }
  const result = await host.exportRuns(operator, { section: "export", run: ids[0], compareRun: ids[1] });
  const child = { ...operator, parent: { sessionId: "root", rootSessionId: "root" } } as Session;
  assert.deepEqual(
    await host.analyst.exportRuns(child, { section: "export", run: ids[0], compareRun: ids[1] }),
    result,
  );
  const latest = await host.exportRuns(operator, { section: "export", offset: 0 });
  assert.equal(latest.summaries[0].run, ids[1]);
  await assert.rejects(host.exportRuns(operator, { section: "export", compareRun: ids[1] }));
  const rows = result.body
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  assert.equal(result.bytes, Buffer.byteLength(result.body));
  assert.equal(rows.length, 6);
  assert.equal(rows[1].queries.length, 3);
  assert.equal(rows[2].missingCopy, true);
  assert.equal(rows[3].keywordSightings, 4);
  assert.equal(rows[4].url, ad.url);
  const old = (await db.run(ids[0]))!;
  delete old.keywordAds;
  assert.equal(dataset([old]).summaries[0].keywordSightings, null);
  old.ads[0].fields.body = "a".repeat(8 * 1024 * 1024);
  assert.throws(() => dataset([old]), /8 MiB/);
  await assert.rejects(host.exportRuns(operator, { section: "export", run: "missing" }), /Unknown/);
  await assert.rejects(host.exportRuns(operator, { section: "export", run: ids[0], compareRun: ids[0] }));
});
test("workspace, exploration and export exclude children, revoked callers and scheduled digests", async (t) => {
  const host = service(
    memory(),
    runtime(async () => assert.fail()),
    temporaryBrief(t),
  );
  const slack = {
    auth: {
      current: {
        authenticator: "slack-webhook",
        principalId: "slack:T11:U1",
        attributes: { melonMount: "adwatch", team_id: "T11", channel_id: "C11", user_id: "U1" },
      },
    },
  } as unknown as Session;
  assert.equal(documentAccess(slack)?.audience, documentAccess(operator)?.audience);
  assert.ok(documentAccess(slack)?.writable);
  const digest = {
    auth: {
      current: {
        ...slack.auth.current,
        authenticator: "adwatch-digest",
        attributes: { ...slack.auth.current!.attributes, run: "r" },
      },
    },
  } as unknown as Session;
  const child = { ...operator, parent: {} } as Session;
  const revoked = {
    auth: {
      current: { ...slack.auth.current, attributes: { ...slack.auth.current!.attributes, team_id: "T12" } },
    },
  } as unknown as Session;
  const parent = { sessionId: "root", rootSessionId: "root" };
  const specialist = { ...slack, parent } as Session;
  assert.equal(documentAccess(specialist), null);
  assert.equal((await analystDocuments(specialist))?.audience, documentAccess(slack)?.audience);
  assert.deepEqual(Object.keys(host.analyst).sort(), ["explore", "exportRuns", "readFocus", "results"]);
  const { revision } = (await host.focus(slack)) as { revision: string };
  const saved = await host.focus(slack, "Staffing agencies", revision);
  assert.deepEqual(await host.analyst.readFocus(specialist), saved);
  await assert.rejects(host.focus(specialist, "overwrite", revision), /Access denied/);
  await assert.rejects(host.manage(specialist, { action: "check" }, signal), /Access denied/);
  await assert.rejects(host.schedule(specialist, { action: "list", target: "check" }), /Access denied/);
  for (const session of [
    slack,
    child,
    { ...digest, parent },
    { ...revoked, parent },
    { ...slack, parent: { ...parent, sessionId: "nested" } },
  ] as Session[]) {
    assert.equal(await analystDocuments(session), null);
    await assert.rejects(host.analyst.readFocus(session), /Access denied/);
    await assert.rejects(host.analyst.results(session, {}), /Access denied/);
    await assert.rejects(host.analyst.exportRuns(session, { section: "export" }), /Access denied/);
    await assert.rejects(host.analyst.explore(session, query, signal), /Access denied/);
  }
  for (const session of [child, digest, revoked]) {
    assert.equal(documentAccess(session), null);
    await assert.rejects(host.explore(session, query, signal), /Access denied/);
    await assert.rejects(host.exportRuns(session, { section: "export", run: "r" }), /Access denied/);
  }
});
test("LinkedIn employee ads sharing an ID do not silently name the company after an author", async () => {
  const api = discovery(
    signal,
    async () =>
      ({
        provider: "linkedin_ad_library",
        country: "US",
        id: "a",
        resolved_page_id: "42",
        advertisers: [{ page_id: "42", name: "Employee" }],
        ads: ["Employee", "Asana", "monday.com"].map((name) => ({ advertiser: { name, page_id: "42" } })),
      }) as never,
  );
  const resolve = (slug: string) =>
    api.resolve({ platform: "linkedin", country: "US", company: "linkedin.com/company/" + slug });
  assert.equal((await resolve("asana")).watch.name, "Asana");
  assert.equal((await resolve("mondaydotcom")).watch.name, "monday.com");
  await assert.rejects(resolve("other"), /Ambiguous/);
});

test("unresolved advertisers expose bounded candidates and a broken cursor is not replayed", async () => {
  const sql = memory();
  let calls = 0;
  const rt = runtime(async () => {
    calls++;
    throw { status: 502, serverCode: "ad_library_upstream", retrySameCursor: false };
  });
  const provider = rt.discovery(signal);
  rt.discovery = () => ({
    ...provider,
    resolve: async () => {
      throw {
        serverCode: "ad_library_page_not_found",
        candidates: [{ page_id: "42", page_name: "Example", private: "excluded" }],
      };
    },
  });
  const host = service(sql, rt);
  const missing = await host.explore(
    operator,
    { country: "US", platform: "meta", company: "example.com" },
    signal,
  );
  assert.match(JSON.stringify(missing), /unresolved.*Example/);
  assert.doesNotMatch(JSON.stringify(missing), /excluded/);
  const partial = await host.explore(operator, { ...query, platform: "linkedin", cursor: "second" }, signal);
  assert.match(JSON.stringify(partial), /partial/);
  assert.equal(calls, 1);
  assert.deepEqual(await installationDB(sql).history(0), []);
});

test("LinkedIn partial pages preserve reasons, totals and opt-in delivery dates outside creative copy", async () => {
  const api = discovery(
    signal,
    async (input) =>
      ({
        provider: "linkedin_ad_library",
        country: "US",
        mode: "keyword",
        id: "receipt",
        total_ads: 11,
        pages: [],
        partial: true,
        failed_pages: [{ page: 2, error_code: "ad_library_upstream", stage: "pagination", reason: "shape" }],
        next_cursor: "broken",
        ads: [
          {
            ad_id: "99",
            carousel: [],
            advertiser: { name: "Example" },
            transparency: input.include_details ? { start_date: "2026-12-01", end_date: null } : null,
          },
        ],
      }) as never,
  );
  const target = { kind: "keyword", platform: "linkedin", value: "Example" } as const;
  assert.equal((await api.search(target, "US")).ads[0].delivery, undefined);
  const result = await api.search(target, "US", undefined, true);
  assert.equal(result.reportedTotal, 11);
  assert.equal(result.cursor, undefined);
  assert.equal(result.gap, "ad_library_upstream pagination shape");
  assert.deepEqual(result.ads[0].delivery, { start: "2026-12-01", end: undefined });
  assert.deepEqual(result.ads[0].fields, {});
});
