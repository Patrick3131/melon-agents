import { screen } from "../agent/lib/screen";
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import type { Query } from "@melon/agent-runtime/host";
import { linkedinSource, linkedinUrl, type Source } from "@melon/tool-providers/linkedin";
import { results } from "../host/results";
import { installationScope, monitor } from "../agent/lib/monitor";
import { checkDue } from "../host/checks";
function database() {
  const db = new DatabaseSync(":memory:");
  const sql: Query = async (statement, args = []) => {
    const values: (string | number)[] = [];
    const q = statement.replace(/\$(\d+)/g, (_, n) => {
      values.push(args[Number(n) - 1]);
      return "?";
    });
    return db.prepare(q).all(...values);
  };
  return sql;
}
const profiles = ["a", "b", "c"].map((s) => "https://www.linkedin.com/in/" + s);
const settings = {
  profiles,
};
const due = { cron: "0 7 * * *", timezone: "Europe/Berlin", next: 1 };
const now = Date.parse("2026-01-01T10:00:00Z");
const url = "https://www.linkedin.com/posts/demo-";
const allow = () => true;
const page = <T>(items: T[]) => ({ items, incomplete: false, skipped: 0 });
function fixture(publishedAt = now) {
  const state = { actor: "p1", comments: false, fail: false, calls: 0 };
  const source: Source = {
    async posts(watch) {
      state.calls++;
      const i = profiles.indexOf(watch);
      return page(
        [[1, 2], [3, 4], [5]][i].map((n) => ({
          url: url + n,
          text: "Topic",
          published: new Date(publishedAt).toISOString(),
        })),
      );
    },
    async events(post, kind) {
      state.calls++;
      if (state.fail && post === url + 1) throw Error("provider");
      if (kind === "comment" && !state.comments) return page([]);
      return page([
        {
          actor: state.actor,
          profile: "https://www.linkedin.com/in/" + state.actor,
          name: "Same name",
          headline: "Clinical Affairs",
          kind,
          key: kind,
          evidence: "Like",
          occurred: "",
        },
      ]);
    },
  };
  return { state, source };
}
test("baseline, restart, repeated engagement, late comments, changed actors and isolation", async () => {
  const sql = database(),
    db = monitor(sql, "one"),
    { source, state } = fixture();
  await db.configure(settings);
  const first = await db.refresh(source, allow, undefined, now);
  assert.equal(first?.added, 1);
  assert.equal(first?.events, 5);
  const next = monitor(sql, "one");
  const report = await next.report({ minProfiles: 3, headline: "clinical" });
  assert.equal(report.people[0].posts.length, 5);
  assert.equal((await monitor(sql, "two").report()).total, 0);
  const t = now + 86400000;
  await next.configure({ ...settings, schedule: { ...due, next: t } });
  assert.equal((await next.refresh(source, allow, t, t))?.events, 0);
  assert.equal(await next.refresh(source, allow, t, t), undefined);
  state.comments = true;
  assert.equal((await next.refresh(source, allow, undefined, t + 1))?.returning, 1);
  assert.equal((await next.report()).people[0].posts.length, 5);
  state.actor = "p2";
  const changed = await next.refresh(source, allow, undefined, t + 2);
  assert.equal(changed?.added, 1);
  assert.equal((await next.report()).total, 2);
  assert.equal((await next.report({ run: changed?.id })).total, 1);
  await next.purge();
  assert.equal((await next.report()).total, 0);
});
test("pause, revoked permission, partial coverage and concurrent refresh", async () => {
  const db = monitor(database(), "test"),
    { source, state } = fixture();
  await db.configure({ ...settings, schedule: due });
  await db.changeSchedule({ action: "pause", name: "recurring" });
  assert.equal(await db.refresh(source, allow, 1), undefined);
  await db.configure(settings);
  assert.equal(await db.refresh(source, () => false), undefined);
  const result = await db.refresh(source, allow, undefined, now);
  assert.equal(state.calls, 13);
  assert.deepEqual(result!.issues, []);
  state.fail = true;
  const runs = await Promise.all([
    db.refresh(source, allow, undefined, now + 1),
    db.refresh(source, allow, undefined, now + 1),
  ]);
  assert.equal(runs.filter(Boolean).length, 1);
  assert.match(runs.find(Boolean)!.issues.join(), /failed/);
});
test("Monid routes, full reaction pages, invalid URLs and organization accounts", async () => {
  const api = linkedinSource({
    async run(provider, endpoint, input) {
      if (provider === "ploid")
        return {
          data: {
            elements: [{ linkedinUrl: url + "1" }, { linkedinUrl: "https://invalid.com" }],
          },
        };
      assert.equal(endpoint, "/linkedin.post_reactions");
      assert.equal(Reflect.get(input, "body").route, "fetchin");
      assert.ok(!("max_cost_usd" in Reflect.get(input, "body")));
      return {
        data: {
          items: Array.from({ length: 100 }, (_, i) => ({
            actor: {
              id: i,
              position: "Director",
              type: i ? "profile" : "company",
            },
          })),
        },
      };
    },
  });
  assert.equal((await api.posts("https://www.linkedin.com/company/acme")).skipped, 1);
  const results = await api.events(url + "1", "reaction");
  assert.equal(results.incomplete, true);
  assert.equal(results.items.length, 99);
  assert.equal(linkedinUrl("https://linkedin.com.fake/in/a", "watch"), "");
  assert.equal(linkedinUrl(profiles[0] + "?tracking=removed", "watch"), profiles[0]);
});
test("checkDue delivery retries the committed run without buying the same data again", async () => {
  Object.assign(process.env, {
    TRACKER_SLACK_TEAM: "T1",
    TRACKER_SLACK_CHANNELS: "C1",
    TRACKER_SLACK_NOTIFY_CHANNEL: "C1",
    TRACKER_SLACK_BOT_TOKEN: "fixture",
    TRACKER_SLACK_SIGNING_SECRET: "fixture",
    MONID_API_KEY: "fixture",
  });
  const sql = database(),
    { source, state } = fixture(Date.now());
  await monitor(sql, "installation").configure({ ...settings, schedule: due });
  await assert.rejects(
    checkDue(
      sql,
      async () => {
        throw Error("offline");
      },
      source,
    ),
    /offline/,
  );
  const n = state.calls;
  const delivered: string[] = [];
  const send = async (_t: string, _c: string, id: string) => {
    delivered.push(id);
  };
  await checkDue(sql, send, source);
  await checkDue(sql, send, source);
  assert.equal(delivered.length, 1);
  assert.equal(state.calls, n);

  // The next occurrence has no changes. Keep history without sending a digest.
  const db = monitor(sql, "installation");
  await db.configure({ ...settings, schedule: { ...due, next: 2 } });
  await checkDue(sql, send, source);
  assert.ok(state.calls > n);
  assert.equal(delivered.length, 1);
  assert.equal((await db.rows("run")).length, 2);
});

test("interpretations are reused until context changes", async () => {
  let body = "medical devices";
  const db = monitor(database(), "focus", async () => ({ body, revision: body }));
  const { source } = fixture();
  await db.configure(settings);
  await db.refresh(source, allow, undefined, now);
  const { url, revision } = (await db.report()).posts[0];
  const analysis = {
    topic: "Unspecified topic",
    relevance: "unclear" as const,
    evidence: "Topic",
    reason: "No workflow or industry is identified.",
  };
  assert.equal(await db.interpret(url, revision, { ...analysis, evidence: "Invented" }), false);
  assert.equal(await db.interpret(url, revision, analysis), true);
  assert.deepEqual((await db.readPost(url))?.analysis, analysis);
  assert.deepEqual((await db.report()).posts.find((p) => p.url === url)?.analysis, analysis);
  body = "new context";
  assert.equal(await db.interpret(url, revision, analysis), false);
  assert.equal((await db.report()).posts.find((p) => p.url === url)?.analysis, undefined);
});

test("the analyst can verify a late detail without a second provider call", async () => {
  const sql = database();
  const db = monitor(sql, "watch");
  const { source, state } = fixture();
  const text = "Conference news. ".repeat(110) + "Literatursuche für klinische Bewertungen";
  const posts = source.posts;
  source.posts = async (watch) => page((await posts(watch)).items.map((p) => ({ ...p, text })));
  await db.configure(settings);
  await db.refresh(source, allow, undefined, now);
  const calls = state.calls;
  const post = (await db.report()).posts[0];
  assert.ok(post.truncated);
  assert.doesNotMatch(post.text, /Literatursuche/);
  const full = await db.readPost(post.url);
  assert.equal(full?.text, text);
  assert.equal(await monitor(sql, "other").readPost(post.url), null);
  const analysis = {
    topic: "Clinical evaluation literature searches",
    evidence: "Literatursuche für klinische Bewertungen",
    reason: "No monitoring focus is saved.",
  };
  assert.equal(await db.interpret(post.url, post.revision, { ...analysis, relevance: "direct" }), false);
  assert.equal(await db.interpret(post.url, post.revision, { ...analysis, relevance: "unclear" }), true);
  assert.equal(state.calls, calls);
});

test("preview is ephemeral and prefers comments without changing watchlist history", async () => {
  const db = monitor(database(), "preview");
  const { source, state } = fixture();
  state.comments = true;
  const preview = await db.preview(source, url + 1, allow);
  assert.equal(preview.total, 1);
  assert.equal(preview.people[0].kind, "comment");
  assert.equal(state.calls, 2);
  const once = await db.preview(source, profiles[0], allow);
  assert.equal(once.total, 1);
  assert.equal(once.posts.length, 2);
  assert.equal(once.posts[0].text, "Topic");
  assert.equal(once.people[0].post, url + 1);
  assert.deepEqual((await db.settings()).profiles, []);
  assert.equal((await db.report()).total, 0);
  assert.equal((await db.report()).run, undefined);
  await db.configure(settings);
  const baseline = await db.refresh(source, allow, undefined, now);
  assert.equal(baseline?.baseline, true);
  assert.equal(baseline?.added, 1);
  state.actor = "different";
  state.fail = true;
  assert.equal((await db.preview(source, url + 1, allow)).issues.length, 2);
  await db.preview(source, url + 2, allow);
  assert.equal((await db.report()).total, 1);
  assert.equal((await db.report()).run?.id, baseline?.id);
});

test("preview validates the URL and checks authorization before both calls", async () => {
  const db = monitor(database(), "preview");
  const { source, state } = fixture();
  await assert.rejects(db.preview(source, "", allow), /Invalid preview/);
  await assert.rejects(db.preview(source, "https://example.com", allow), /Invalid preview/);
  await assert.rejects(
    db.preview(source, url + 1, () => state.calls === 0),
    /Access denied/,
  );
  assert.equal(state.calls, 1);
});

test("legacy budgets never block collection and purge clears the channel", async () => {
  const db = monitor(database(), "legacy");
  const { source, state } = fixture();
  await db.settings();
  await db.save("settings", "active", { ...settings, capCents: 1 });
  await db.refresh(source, allow, undefined, now);
  await db.refresh(source, allow, undefined, now + 1);
  assert.equal(state.calls, 26);
  await db.purge();
  assert.equal((await db.report()).total, 0);
  assert.deepEqual((await db.settings()).profiles, []);
});

test("historical overlap does not include subsequent same-day engagements", async () => {
  const db = monitor(database(), "chronology");
  const { source } = fixture();
  const runs = [];
  for (const [i, profile] of profiles.entries()) {
    await db.configure({ ...settings, profiles: [profile] });
    runs.push(await db.refresh(source, allow, undefined, now + i));
  }
  const first = await db.report({ run: runs[0]?.id });
  const second = await db.report({ run: runs[1]?.id });
  assert.deepEqual(first.people[0].previouslyObservedOn, []);
  assert.deepEqual(second.people[0].previouslyObservedOn, [profiles[0]]);
});

test("one shared schedule has one authorized destination and ignores legacy scopes", async () => {
  Object.assign(process.env, {
    TRACKER_SLACK_TEAM: "T1",
    TRACKER_SLACK_CHANNELS: "C1,G2",
    TRACKER_SLACK_NOTIFY_CHANNEL: "C3",
    TRACKER_SLACK_BOT_TOKEN: "fixture",
    TRACKER_SLACK_SIGNING_SECRET: "fixture",
    MONID_API_KEY: "fixture",
  });
  const sql = database();
  const { source, state } = fixture(Date.now());
  const db = monitor(sql, "installation");
  await db.configure({ ...settings, schedule: due });
  await monitor(sql, "T1/C1").configure({ ...settings, schedule: due });
  const sent: string[] = [];
  const send = async (team: string, channel: string) => {
    sent.push(team + "/" + channel);
  };
  await checkDue(sql, send, source);
  assert.equal(state.calls, 0);
  process.env.TRACKER_SLACK_NOTIFY_CHANNEL = "G2";
  await checkDue(sql, send, source);
  await checkDue(sql, send, source);
  assert.deepEqual(sent, ["T1/G2"]);
  assert.equal((await monitor(sql, "T1/C1").report()).total, 0);
  assert.equal((await db.report()).total, 1);
});

test("schedule edits persist, manual checks leave pause intact and old ticks cannot undo edits", async () => {
  const sql = database();
  const db = monitor(sql, "T1/C1");
  await db.configure(settings);
  assert.equal((await db.report()).schedule, null);
  await db.changeSchedule({ action: "create", expression: { type: "cron", cron: "0 9 * * 1-5" } });
  const original = await db.settings();
  assert.ok(original.schedule!.next! > Date.now());
  await db.changeSchedule({ action: "pause", name: "recurring" });
  await db.advance(original);
  await db.refresh(fixture().source, allow);
  assert.equal((await monitor(sql, "T1/C1").report()).schedule?.next, null);
  assert.ok((await db.changeSchedule({ action: "resume", name: "recurring" })).schedule?.next);
  await assert.rejects(db.changeSchedule({ action: "update", expression: { type: "cron", cron: "60 25 * * *" } }));
  await assert.rejects(db.changeSchedule({ action: "update", expression: { type: "cron", cron: "0 9 * * *", timezone: "wrong" } }));
  assert.equal((await db.report()).schedule?.cron, "0 9 * * 1-5");
  await db.changeSchedule({ action: "remove", name: "recurring" });
  assert.equal((await db.report()).schedule, null);
  assert.deepEqual((await db.report()).profiles, profiles);
});

test("skip zero and unchanged counts independently, reconcile after 48 hours and retry failed reads", async () => {
  const db = monitor(database(), "counts");
  await db.configure({ profiles: [profiles[0]] });
  const calls: string[] = [];
  let reactions = 1,
    comments = 0,
    fail = false,
    partial = false;
  const { source: base, state } = fixture();
  const source: Source = {
    async posts() {
      return page([
        { url: url + 1, text: "", published: new Date(now).toISOString(), reactions, comments },
      ]);
    },
    async events(post, kind) {
      calls.push(kind);
      if (fail) throw Error("offline");
      const data = await base.events(post, kind);
      return { ...data, incomplete: partial };
    },
  };
  const check = (delta: number) => db.refresh(source, allow, undefined, now + delta);
  assert.equal((await check(0))?.calls, 2);
  assert.equal((await check(1))?.calls, 1);
  assert.deepEqual(calls, ["reaction"]);
  state.comments = true;
  comments = 1;
  fail = true;
  assert.equal((await check(2))?.issues.length, 1);
  fail = false;
  partial = true;
  assert.equal((await check(3))?.issues.length, 1);
  partial = false;
  assert.equal((await check(4))?.calls, 2);
  assert.deepEqual(calls, ["reaction", "comment", "comment", "comment"]);
  state.actor = "new-actor";
  assert.equal((await check(2 * 86400000))?.added, 1);
  reactions = 0;
  comments = 0;
  assert.equal((await check(2 * 86400000 + 10))?.calls, 1);
  assert.equal((await db.preview(source, profiles[0], allow)).calls, 1);
});

test("discover unseen posts after a pause without rechecking expired baseline posts", async () => {
  const db = monitor(database(), "paused");
  await db.configure({ profiles: [profiles[0]] });
  const day = 86400000;
  const { source } = fixture();
  const first = await source.posts(profiles[0]);
  source.posts = async () => page([first.items[0]]);
  await db.refresh(source, allow, undefined, now);
  source.posts = async () =>
    page([first.items[0], { ...first.items[1], published: new Date(now + day).toISOString() }]);
  const later = await db.refresh(source, allow, undefined, now + 7 * day);
  assert.deepEqual(later?.newPosts, [url + 2]);
  assert.equal(later?.calls, 3);
  assert.equal((await db.refresh(source, allow, undefined, now + 8 * day))?.calls, 1);
});

test("429 defers remaining calls and preserves incomplete work across a restart", async () => {
  const sql = database();
  const db = monitor(sql, "limited");
  await db.configure({ profiles: [profiles[0]] });
  const { source } = fixture();
  const first = await source.posts(profiles[0]);
  source.posts = async () => page([first.items[0]]);
  const normal = source.events;
  source.events = async () => {
    throw Error("HTTP 429");
  };
  const result = await db.refresh(source, allow, undefined, now);
  assert.equal(result?.calls, 2);
  assert.match(result!.issues.join(), /deferred/);
  source.events = normal;
  const retry = await monitor(sql, "limited").refresh(source, allow, undefined, now + 5 * 86400000);
  assert.equal(retry?.events, 1);
  assert.equal(retry?.calls, 3);
});

test("status avoids post, participant and analysis queries", async () => {
  const sql = database();
  const db = monitor(sql, "status");
  await db.configure(settings);
  const run = await db.refresh(fixture().source, allow, undefined, now);
  const read = monitor(async (q, args) => {
    if (q.startsWith("SELECT")) {
      assert.doesNotMatch(q + JSON.stringify(args), /event|post|analysis/);
      if (q.includes("kind='run'")) assert.match(q, /LIMIT 1/);
    }
    return sql(q, args);
  }, "status");
  const summary = await read.status();
  assert.equal(summary.lastCheck, run?.checkedAt);
  assert.deepEqual(summary.profiles, profiles);
  assert.ok(!("people" in summary));
});

test("ten profiles with three active posts each use 70, 10 and 16 calls as counts change", async () => {
  const db = monitor(database(), "cost");
  const watches = Array.from({ length: 10 }, (_, i) => profiles[0] + i);
  await db.configure({ profiles: watches });
  let changed = false;
  let calls = 0;
  const source: Source = {
    async posts(watch) {
      calls++;
      const index = watches.indexOf(watch);
      return page(
        [0, 1, 2].map((n) => ({
          url: url + (index * 3 + n),
          text: "",
          published: new Date(now).toISOString(),
          reactions: changed && index < 2 ? 2 : 1,
          comments: 1,
        })),
      );
    },
    async events(post, kind) {
      calls++;
      const actors =
        changed && kind === "reaction" && Number(post.slice(url.length)) < 6
          ? ["one", "two"]
          : ["one"];
      return page(
        actors.map((actor) => ({
          actor,
          profile: "",
          headline: "",
          name: actor,
          kind,
          key: actor,
          evidence: "",
          occurred: "",
        })),
      );
    },
  };
  for (const [i, expected] of [70, 10, 16].entries()) {
    calls = 0;
    changed = i === 2;
    const run = await db.refresh(source, allow, undefined, now + i * 3600000);
    assert.equal(calls, expected);
    assert.equal(run?.calls, expected);
    assert.equal(run?.events, [60, 0, 6][i]);
  }
});

test("shared tables include all participants beyond the chat preview, once per actor", async () => {
  const sql = database();
  const db = monitor(sql, installationScope);
  const { source } = fixture();
  await db.configure({ profiles: profiles.slice(0, 1) });
  await db.refresh({
    ...source,
    async events(post, kind) {
      if (kind === "comment" && post !== url + 1) return page([]);
      return page(Array.from({ length: kind === "comment" ? 1 : 40 }, (_, i) => ({
        actor: String(i),
        profile: "https://www.linkedin.com/in/person-" + i,
        name: "Person " + i,
        headline: "Clinical Affairs",
        kind, key: kind + i, evidence: kind === "comment" ? "A substantive comment" : "Like", occurred: "",
      })));
    },
  }, allow, undefined, now);
  const [people, posts, watchlist] = await results(sql);
  assert.equal(watchlist.name, "Watchlist");
  assert.deepEqual(watchlist.rows, [[
    { label: "a", href: profiles[0] }, "Person", "Automatic checks off", new Date(now).toISOString(),
  ]]);
  assert.equal(people.rows.length, 40);
  assert.equal(posts.rows.length, 2);
  assert.deepEqual(people.rows[0], [
    { label: "Person 0", href: "https://www.linkedin.com/in/person-0" },
    "Clinical Affairs", "Comment and reaction", 2, new Date(now).toISOString(), new Date(now).toISOString(),
    { label: "View post", href: url + 1 },
  ]);
  assert.equal((await monitor(sql, "another").results()).people.length, 0);
  await db.purge();
  assert.deepEqual((await results(sql)).map(t => t.rows.length), [0, 0, 0]);
});

test("people dates use original discoveries and only advance for new engagements", async () => {
  const sql = database();
  const db = monitor(sql, installationScope);
  const { source, state } = fixture();
  await db.configure(settings);
  await db.refresh(source, allow, undefined, now);
  const dates = async () => {
    const [people] = await results(sql);
    return ["First seen", "Last seen"].map(name => people.rows[0][people.columns.findIndex(c => c.label === name)]);
  };
  const first = new Date(now).toISOString();
  await db.refresh(source, allow, undefined, now + 60000);
  assert.deepEqual(await dates(), [first, first]);
  state.comments = true;
  await db.refresh(source, allow, undefined, now + 86400000);
  assert.deepEqual(await dates(), [first, new Date(now + 86400000).toISOString()]);
});

test("missing Slack setup keeps a configured watchlist check visible", async () => {
  const { installation } = await import("../host/index");
  const team = process.env.TRACKER_SLACK_TEAM;
  try {
    delete process.env.TRACKER_SLACK_TEAM;
    const sql = database();
    await monitor(sql, installationScope).configure({ ...settings, schedule: due });
    assert.equal(installation.scheduling?.state, "setup_required");
    const status = await installation.status!(sql);
    assert.equal(status.schedules?.[0]?.state, "blocked");
    assert.equal(status.schedules?.[0]?.next, null);
    process.env.TRACKER_SLACK_TEAM = "T123";
    assert.equal(installation.scheduling?.state, "ready");
  } finally {
    if (team === undefined) delete process.env.TRACKER_SLACK_TEAM;
    else process.env.TRACKER_SLACK_TEAM = team;
  }
});

test("one-time collection uses saved results on retry, even while recurrence is paused", async () => {
  Object.assign(process.env, {
    TRACKER_SLACK_TEAM: "T1", TRACKER_SLACK_CHANNELS: "C1", TRACKER_SLACK_NOTIFY_CHANNEL: "C1",
    TRACKER_SLACK_BOT_TOKEN: "fixture", TRACKER_SLACK_SIGNING_SECRET: "fixture", MONID_API_KEY: "fixture",
  });
  const sql = database();
  const db = monitor(sql, installationScope);
  const { state, source } = fixture(Date.now());
  const paused = { ...due, next: null };
  await db.configure({ ...settings, schedule: paused });
  const delayed = { action: "create", expression: { type: "delay", minutes: 30 } } as const;
  const cfg = await db.changeSchedule(delayed);
  assert.ok(cfg.once!.next > Date.now());
  assert.deepEqual(cfg.schedule, paused);
  await assert.rejects(db.changeSchedule(delayed), /already exists/);
  const sends: string[] = [];
  const send = async (_team: string, _channel: string, id: string) => { sends.push(id); };
  await checkDue(sql, send, source);
  assert.equal(state.calls, 0);
  await db.changeSchedule({ action: "remove", name: "once" });
  assert.equal((await db.settings()).once, undefined);
  const when = Math.floor(Date.now() / 60000) * 60000;
  await db.configure({ ...cfg, once: { ...cfg.once!, next: when } });
  await assert.rejects(checkDue(sql, async () => { throw Error("offline"); }, source), /offline/);
  const bought = state.calls;
  assert.ok(bought > 0);
  await checkDue(sql, send, source);
  await checkDue(sql, send, source);
  assert.deepEqual(sends, ["scheduled-" + when]);
  const { status } = await import("../host/results");
  const { scheduleHistory } = await status(sql);
  assert.equal(scheduleHistory?.length, 1);
  assert.equal(scheduleHistory?.[0].scheduledAt, when);
  assert.equal(scheduleHistory?.[0].name, "One-time watchlist check");
  assert.equal(state.calls, bought);
  assert.deepEqual(await db.settings(), { ...settings, schedule: paused });
  assert.equal((await db.status()).once, undefined);
});

test("scheduled history exposes saved warnings with validated sources and no raw run payload", async () => {
  const { status } = await import("../host/results");
  const sql = database();
  await monitor(sql, installationScope).settings();
  const post = "https://www.linkedin.com/posts/demo_case-study-activity-123";
  const run = {
    id: "scheduled-" + now, checkedAt: new Date(now).toISOString(), private: "internal",
    issues: [
      "Limited post coverage: " + profiles[0],
      "comment coverage limited (7 observed, 13 reported, 0 skipped): " + post,
      "Rate limited (HTTP 429).",
      "Post list unavailable: https://untrusted.example/test",
    ],
  };
  await sql("INSERT INTO tracker_data VALUES ($1,'run',$2,$3,$4)", [installationScope, run.id, JSON.stringify(run), now]);
  const history = (await status(sql)).scheduleHistory;
  assert.deepEqual(history?.[0].issues, [
    { message: "Limited post coverage", source: { href: profiles[0], label: "a" } },
    { message: "Comment coverage limited (7 observed, 13 reported, 0 skipped)", source: { href: post, label: "Post · case study" } },
    { message: "Rate limited (HTTP 429)." },
    { message: "Post list unavailable" },
  ]);
  assert.doesNotMatch(JSON.stringify(history), /internal/);
});

test("one-time checks retain the verified destination and never redirect to another channel", async () => {
  Object.assign(process.env, {
    TRACKER_SLACK_TEAM: "T1", TRACKER_SLACK_CHANNELS: "C1,C2", TRACKER_SLACK_NOTIFY_CHANNEL: "C2",
    TRACKER_SLACK_BOT_TOKEN: "fixture", TRACKER_SLACK_SIGNING_SECRET: "fixture", MONID_API_KEY: "fixture",
  });
  const sql = database();
  const db = monitor(sql, installationScope);
  await db.configure(settings);
  const origin = { team: "T1", channel: "C1", thread: "1797457440.000123" };
  const expression = { type: "delay", minutes: 10 } as const;
  await db.changeSchedule({ action: "create", expression }, origin);
  const cfg = await db.changeSchedule({ action: "update", expression });
  assert.deepEqual(cfg.once?.origin, origin);
  const { status } = await import("../host/results");
  assert.ok(!JSON.stringify(await status(sql)).includes(origin.thread));
  await db.configure({ ...cfg, once: { ...cfg.once!, next: Date.now() - 1 } });
  await checkDue(sql, async () => assert.fail("Notification must not change channels"), fixture(Date.now()).source);
  assert.match(JSON.stringify((await status(sql)).scheduleHistory), /original thread is no longer available/);
});

test("modeled week across five accounts", async t => {
  const sql = database();
  const db = monitor(sql, installationScope);
  const monday = Date.parse("2026-01-05T07:00:00Z");
  const accounts = ["in/a", "in/b", "company/c", "company/d", "company/e"]
    .map(path => "https://www.linkedin.com/" + path);
  const headlines: Record<number, string> = {
    1: "Director of Regulatory Affairs",
    2: "Independent regulatory consultant",
    97: "Clinical Evaluation Manager",
  };
  const range = (first: number, last: number) =>
    Array.from({ length: last - first + 1 }, (_, i) => first + i);
  // Synthetic actor IDs recur across posts. Actor 4 reacts and comments on one post.
  const posts = [
    { day: 0, account: 0, likes: range(1, 16), notes: [4] },
    { day: 0, account: 1, likes: range(18, 31), notes: [17] },
    { day: 0, account: 2, likes: range(33, 46), notes: [32] },
    { day: 0, account: 3, likes: range(47, 61), notes: [] },
    { day: 0, account: 4, likes: range(62, 76), notes: [] },
    { day: 1, account: 0, likes: [2, 3, 4, ...range(77, 84)], notes: [] },
    { day: 2, account: 1, likes: [2, 17, 18, ...range(85, 96)], notes: [1] },
    { day: 4, account: 2, likes: [2, 5, 19, 32, 33, 34, ...range(98, 111)], notes: [97] },
    { day: 5, account: 3, likes: [2, 62, ...range(112, 114)], notes: [] },
    { day: 6, account: 4, likes: [2, 62, ...range(115, 120)], notes: [47] },
  ].map((p, i) => ({
    ...p, url: url + i, text: "Clinical evidence and guidance",
    reactions: p.likes.length, comments: p.notes.length,
    published: new Date(monday + p.day * 86400000 - 3600000).toISOString(),
  }));
  const notes: Record<number, string> = {
    1: "The revised guidance affects our clinical evaluation plan.",
    97: "How do you document a literature search for a clinical evaluation?",
  };
  const days = [];
  for (let day = 0; day < 7; day++) {
    const at = monday + day * 86400000;
    const calls = { feed: 0, reaction: 0, comment: 0 };
    const source: Source = {
      async posts(watch) {
        calls.feed++;
        return page(posts.filter(p => p.day <= day && accounts[p.account] === watch).reverse());
      },
      async events(post, kind) {
        calls[kind]++;
        const p = posts.find(p => p.url === post)!;
        const ids = kind === "reaction" ? p.likes : p.notes;
        return page(ids.map(id => ({
          actor: String(id), name: "Example " + id, headline: headlines[id] ?? "",
          profile: "https://www.linkedin.com/in/example-" + id, kind, key: kind,
          evidence: kind === "reaction" ? "Like" : notes[id] ?? "Thanks", occurred: "",
        })));
      },
    };
    const baseline = day === 0 ? await screen(source, accounts, allow, false, at) : undefined;
    if (baseline) await db.configure({ profiles: [...baseline.initial.keys()] });
    const run = await db.refresh(source, allow, undefined, at, baseline?.initial, baseline?.calls);
    assert.ok(run);
    assert.deepEqual(run.issues, []);
    assert.equal(run.calls, calls.feed + calls.reaction + calls.comment);
    days.push([run.posts, run.added, run.returning, run.events, calls.feed, calls.reaction, calls.comment]);
  }
  const { people } = await db.results();
  const across = people.filter(p => p.profiles.length > 1);
  const repeats = people.filter(p => new Set(p.group.map(e => e.first)).size > 1);
  const columns = ["posts", "new", "returning", "actions", "feeds", "reaction reads", "comment reads"];
  t.diagnostic([columns, ...days].map(row => row.join(", ")).join("\n"));
  t.diagnostic(`${people.length} people, ${repeats.length} returned, ${across.length} across accounts`);
  assert.deepEqual(days, [
    [5, 76, 0, 77, 5, 5, 3],
    [1, 8, 3, 11, 5, 1, 0],
    [1, 12, 4, 16, 5, 6, 4],
    [0, 0, 0, 0, 5, 1, 0],
    [1, 15, 6, 21, 5, 2, 2],
    [1, 3, 2, 5, 5, 1, 0],
    [1, 6, 3, 9, 5, 2, 2],
  ]);
  assert.equal(repeats.length, 13);
  assert.equal(across.length, 6);
  assert.equal(across.find(p => p.actor === "2")?.profiles.length, 5);
  assert.deepEqual(across.find(p => p.actor === "1")?.group.map(e => e.evidence), [notes[1], "Like"]);
  assert.equal(people.find(p => p.actor === "97")?.group.length, 1);
  const tables = await results(sql);
  assert.equal(tables[0].rows.length, 120);
  assert.equal(tables[1].rows.length, 10);
});
