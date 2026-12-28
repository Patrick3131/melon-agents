import { later, seed, scripted, page, verifyDocs } from "./fixtures/adwatch-analysis.mjs";
import { slackProgress } from "./fixtures/slack-progress.mjs";
// Run with node deployment/tests/tracker-slack.mjs after building the backend.
// Exercise both installed agents through Eve's signed webhook on loopback.
import { DatabaseSync } from "node:sqlite";
import { modelReply } from "./fixtures/model-response.mjs";
import { localRecoveryOptions } from "../../apps/backend/scripts/local-recovery.mjs";
import { fixtureApp } from "../../apps/backend/scripts/fixture-app.mjs";
import { createServer } from "node:http";
import { createHmac, randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const team = "T12345678",
  tracker = "C88888888",
  other = "C77777777",
  partner = tracker;
const user = "U12345678",
  viewer = "U22222222",
  bot = "UBOT12345",
  secret = "tracker-fixture-only",
  partnerSecret = "local-simulation-only";
const adwatch = process.argv.includes("--adwatch");
const analysisTrial = adwatch && process.argv.includes("--analysis");
const analysisReply = scripted();
const liveAds = adwatch && process.argv.includes("--live-ads");
const discoveryTrial = liveAds && process.argv.includes("--discover");
const fixturePort = process.argv.find(arg => /^--port=[1-9]\d{3}$/.test(arg))?.slice(7) ??
  (!liveAds ? "3335" : !analysisTrial ? "3336" : process.argv.includes("--strategy") ? "3339" :
    process.argv.includes("--delegate") ? "3338" : "3337");
const root = "http://127.0.0.1:" + fixturePort;
let thread = String(Date.now() / 1000);
const posts = [];
const progress = slackProgress();
let refusedEdit = false;
const baseline = process.argv.includes("--baseline");
const revoked = process.argv.includes("--revoked");
let denied = false;
const singleReport = process.argv.includes("--single-report");
const report = revoked || singleReport || process.argv.includes("--report");
const onceOnly = process.argv.includes("--once");
const scheduled = onceOnly || process.argv.includes("--scheduled");
let analysisRequest;
let failure,
  calls = 0;
let webTask,
  webLookups = 0;
const started = new Set();
const basics = ["bash", "read_file", "write_file", "edit_file", "glob", "grep"];
function webResponse(names, text, messages) {
  const followup = text.includes("web-followup");
  assert.ok(calls < 28, "Unexpected research loop");
  if (names.includes("tracker__web_researcher")) {
    assert.ok(!names.includes("tracker__crawl"));
    if (!started.has("coordinator")) {
      started.add("coordinator");
      return ["tracker__bash", { command: "echo coordinator-only > notes.txt && cat notes.txt" }];
    }
    if (!started.has("initial")) assert.match(String(messages.at(-1).content), /coordinator-only/);
    if (text.includes("confirm-web-focus")) {
      if (!started.has("isolation")) {
        started.add("isolation");
        return ["tracker__read_file", { filePath: "notes.txt" }];
      }
      if (!started.has("status")) {
        started.add("status");
        assert.match(String(messages.at(-1).content), /coordinator-only/);
        return ["tracker__people", { statusOnly: true }];
      }
      const saved = JSON.parse(messages.at(-1).content);
      if (saved.focusRevision) {
        assert.equal(saved.focus, "");
        assert.deepEqual(saved.profiles, []);
        assert.equal(saved.monitoring.schedule, null);
        return [
          "tracker__focus",
          { body: "Prioritize medical device manufacturers.", revision: saved.focusRevision },
        ];
      }
      assert.equal(saved.body, "Prioritize medical device manufacturers.");
      return "Website focus saved.";
    }
    const phase = followup ? "followup" : "initial";
    if (!started.has(phase)) {
      started.add(phase);
      if (followup) {
        assert.ok(webTask);
        return [
          "tracker__web_researcher",
          { taskId: webTask, message: "web-followup revisit notes" },
        ];
      }
      return ["tracker__web_researcher", { message: "web-fixture research https://example.com" }];
    }
    webTask ??= text.match(/tracker__web_researcher-[a-z0-9]+/i)?.[0];
    if (!text.includes(followup ? "Reused research." : "Website evidence."))
      return ["eve__task_wait", {}];
    return followup ? "Follow-up verified." : "Focus proposed.";
  }
  for (const tool of [
    "crawl",
    "crawl_read",
    "crawl_interact",
    "web_answer",
    ...basics,
    "workflow",
  ])
    assert.ok(
      names.some((name) => name.split("__").at(-1) === tool),
      tool + ": " + names.join(","),
    );
  assert.ok(
    !names.some((n) =>
      /web_fetch|partner__|manage|remember|people|schedule|focus|youtube|reddit|ad_library/.test(n),
    ),
  );
  const last = String(messages.at(-1).content);
  if (followup) {
    assert.match(text, /Website evidence/);
    if (!started.has("read")) {
      started.add("read");
      return [names.find((n) => n.split("__").at(-1) === "bash"), { command: "cat notes.txt" }];
    }
    assert.match(last, /device-makers-812/);
    return "Reused research.";
  }
  if (!started.has("write")) {
    started.add("write");
    const write = names.find((n) => n.split("__").at(-1) === "write_file");
    return [
      "workflow",
      {
        js: `const data = await tools.tracker__web_answer({query:"example.com target audience"});
      await tools.${write}({filePath:"notes.txt",content:data.content});
      return data.content;`,
      },
    ];
  }
  assert.match(last, /device-makers-812/);
  return "Website evidence.";
}

function respond({ messages, tools }) {
  calls++;
  const names = tools.map((t) => t.function.name);
  const text = JSON.stringify(messages);
  assert.doesNotMatch(text, /denied-marker|excluded-message/);
  if (adwatch) {
    if (analysisTrial) return analysisReply(messages, names);
    assert.ok(names.includes("adwatch__results"), names.join(","));
    assert.ok(!names.some((n) => n.startsWith("tracker__")));
    if (scheduled) {
      assert.ok(!names.some((n) => /ad_library|bash|write_file|read_file|workflow/.test(n)));
      assert.doesNotMatch(JSON.stringify(messages), /Profile exported ads/);
      assert.ok(names.includes("adwatch__no_reply"), names.join(","));
      assert.ok(!names.some((n) => /adwatch__(manage|schedule|web_researcher|ad_analyst|ad_library)/.test(n)));
      if (messages.at(-1).role !== "tool") return ["adwatch__focus", {}];
      const result = JSON.parse(messages.at(-1).content);
      if (result.body !== undefined) {
        assert.equal(result.body, "staffing buyers");
        assert.match(result.revision, /^[a-f0-9]{64}$/);
        return ["adwatch__results", {}];
      }
      assert.equal(result.settings, undefined);
      assert.equal(result.observed, 1);
      return "One new ad observed.";
    }
    if (messages.at(-1).role !== "tool") return ["adwatch__results", {}];
    const saved = JSON.parse(messages.at(-1).content);
    assert.deepEqual(saved.settings.watches, []);
    return text.includes("ad-followup") ? "No watches yet." : "Ad monitor ready.";
  }
  assert.doesNotMatch(text, /Profile exported ads/);
  if (report) {
    if (text.includes("create-report-fixture")) {
      assert.ok(names.includes("tracker__schedule"), names.join(","));
      assert.ok(!names.some(n => n.startsWith("schedule__")));
      if (messages.at(-1).role !== "tool") return ["tracker__schedule", {
        action: "create", target: "report", name: "weekly-summary", task: "saved-summary-fixture",
        expression: singleReport
          ? { type: "single", at: "2026-01-15T07:00", timezone: "Europe/Berlin" }
          : { type: "cron", cron: "0 7 * * *", timezone: "Europe/Berlin" },
      }];
      const result = String(messages.at(-1).content);
      assert.match(result, /weekly-summary/);
      return "Scheduled summary.";
    }
    assert.match(text, /saved-summary-fixture/);
    assert.ok(names.includes("tracker__people"), names.join(","));
    assert.ok(!names.some(n => /tracker__(manage|focus|schedule|bash|web_researcher|post_analyst)/.test(n)), names.join(","));
    if (messages.at(-1).role !== "tool") return ["tracker__people", { days: 7 }];
    const saved = JSON.parse(messages.at(-1).content);
    assert.equal(saved.monitoring.status, "off");
    assert.equal(saved.monitoring.lastCheck, null);
    return "No checks this week.";
  }
  if (text.includes("dashboard-marker")) {
    assert.ok(names.includes("tracker__people"), names.join(","));
    assert.ok(!names.some(n => n.startsWith("partner__")));
    if (text.includes("back-in-thread")) {
      assert.match(text, /Original thread continued/);
      assert.ok(names.includes("no_reply"));
      return "Back in Slack.";
    }
    if (text.includes("dashboard-marker continue thread")) {
      assert.match(text, /Baseline saved/);
      return "Original thread continued.";
    }
    assert.doesNotMatch(text, /tracker-marker/);
    if (text.includes("dashboard-marker follow up")) {
      assert.match(text, /Dashboard started/);
      return "Dashboard continued.";
    }
    if (messages.at(-1).role !== "tool") return ["tracker__people", { statusOnly: true }];
    assert.match(JSON.stringify(messages.at(-1)), /fixture/);
    return "Dashboard started.";
  }
  if (text.includes("web-fixture") || text.includes("web-followup"))
    return webResponse(names, text, messages);
  if (baseline) {
    if (text.includes("analysis-fixture") && !names.includes("tracker__manage")) {
      assert.ok(analysisRequest);
      assert.ok(names.includes("tracker__remember"), names.join(","));
      assert.ok(
        !names.some((n) =>
          ["no_reply", "web_fetch", "tracker__manage", "tracker__people", "tracker__focus"].includes(n),
        ),
      );
      for (const name of [...basics, "workflow"]) assert.ok(names.includes(name), names.join(","));
      if (messages.at(-1).role !== "tool")
        return ["workflow", {
          js: `const post = await tools.tracker__read_post({url:${JSON.stringify(analysisRequest.url)}});
          await tools.bash({command:"echo analyst-ready"});
          return post.text.slice(-40);`,
        }];
      if (!started.has("analyst")) {
        started.add("analyst");
        assert.match(String(messages.at(-1).content), /Clinical evaluation literature screening/);
        return ["tracker__remember", analysisRequest];
      }
      assert.equal(JSON.parse(messages.at(-1).content).saved, true);
      return "Interpretation cached.";
    }
    if (text.includes("shared-marker")) {
      assert.doesNotMatch(text, /tracker-marker|timing-set|Baseline saved/);
      if (messages.at(-1).role !== "tool") return ["tracker__people", {}];
      const result = JSON.parse(messages.at(-1).content);
      assert.equal(result.focus, "clinical devices");
      assert.equal(result.profiles.length, 1);
      assert.equal(result.total, 1);
      assert.equal(result.monitoring.schedule.cron, "0 9 * * 1-5");
      assert.equal(result.monitoring.notificationChannel, tracker);
      return "Shared tracker verified.";
    }
    if (text.includes("edit-focus-marker")) {
      if (messages.at(-1).role !== "tool") return ["tracker__people", { statusOnly: true }];
      const result = JSON.parse(messages.at(-1).content);
      if (result.focusRevision) {
        assert.ok(result.monitoring.lastCheck);
        assert.ok(!("people" in result));
        assert.match(result.focus, /clinical devices/);
        return [
          "tracker__focus",
          { body: "# Monitoring focus\nClinical affairs", revision: result.focusRevision },
        ];
      }
      assert.match(result.body, /Clinical affairs/);
      return "Focus saved.";
    }
    const action = [...text.matchAll(/timing-(set|pause|resume|remove|once|cancel)/g)].at(-1)?.[1];
    if (action && !text.includes("remove-marker")) {
      if (messages.at(-1).role !== "tool") {
        const input = action === "set" ? { action: "create", expression: { type: "cron", cron: "0 9 * * 1-5", timezone: "Europe/Berlin" } }
          : action === "once" ? { action: "create", expression: { type: "delay", minutes: 30 } }
          : action === "cancel" ? { action: "remove", name: "once" } : { action, name: "recurring" };
        return ["tracker__schedule", { target: "check", ...input }];
      }
      const result = JSON.parse(messages.at(-1).content);
      if (action === "once" || action === "cancel") {
        assert.equal(!!result.monitoring.once, action === "once");
        assert.equal(result.monitoring.status, "paused");
        return "Schedule updated.";
      }
      assert.equal(result.monitoring.schedule?.cron, action === "remove" ? undefined : "0 9 * * 1-5");
      const expected = action === "pause" ? "paused" : action === "remove" ? "off" : "active";
      assert.equal(result.monitoring.status, expected);
      assert.equal(!!result.monitoring.nextCheck, expected === "active");
      return "Schedule updated.";
    }
    if (text.includes("remove-marker")) {
      if (messages.at(-1).role !== "tool")
        return ["tracker__manage", { action: "set", profiles: [] }];
      assert.deepEqual(JSON.parse(messages.at(-1).content).profiles, []);
      return "Watchlist cleared.";
    }
    if (analysisRequest) {
      if (text.includes("Interpretation cached.")) return "Baseline saved.";
      assert.ok(calls < 12, "Analyst did not return");
      return ["eve__task_wait", {}];
    }
    if (messages.at(-1).role !== "tool")
      return [
        "tracker__manage",
        {
          action: "set",
          profiles: ["https://www.linkedin.com/in/fixture", "https://www.linkedin.com/in/quiet"],
        },
      ];
    const saved = JSON.parse(messages.at(-1).content);
    assert.equal(saved.monitoring.status, "off");
    assert.equal(saved.monitoring.nextCheck, null);
    assert.equal(saved.monitoring.lastCheck, saved.run.checkedAt);
    assert.equal(saved.total, 1, JSON.stringify(saved));
    assert.deepEqual(
      saved.checks.map((c) => [c.status, c.medianReactions, c.accepted]),
      [
        ["small_sample", 14, true],
        ["low_engagement", 4, false],
      ],
    );
    assert.equal(saved.run.calls, 4); // Both screened profiles plus reactions and comments.
    assert.deepEqual(saved.profiles, ["https://www.linkedin.com/in/fixture"]);
    const { url, revision } = saved.posts[0];
    assert.ok(saved.posts[0].truncated);
    assert.doesNotMatch(saved.posts[0].text, /literature screening/);
    analysisRequest = {
      url,
      revision,
      analysis: {
        topic: "Clinical evaluation",
        relevance: "unclear",
        evidence: "Clinical evaluation literature screening",
        reason: "The post mentions screening but no monitoring focus has been saved.",
      },
    };
    assert.ok(names.includes("tracker__post_analyst"), names.join(","));
    return [
      "tracker__post_analyst",
      { message: "analysis-fixture " + JSON.stringify({ url, revision }) },
    ];
  }
  if (scheduled) {
    assert.ok(!names.includes("tracker__web_researcher"));
    assert.ok(!names.includes("tracker__bash"));
    assert.match(text, /scheduled-\d+/);
    assert.ok(!names.includes("tracker__manage"));
    assert.ok(!names.includes("tracker__schedule"));
    assert.ok(!names.includes("tracker__focus"));
    assert.ok(names.includes("tracker__people"), names.join(","));
    if (messages.at(-1).role !== "tool") return ["tracker__people", {}];
    const saved = JSON.parse(messages.at(-1).content);
    assert.equal(saved.monitoring.status, onceOnly ? "off" : "active");
    assert.equal(saved.monitoring.lastCheck, saved.run.checkedAt);
    assert.equal(saved.total, 1, JSON.stringify(saved));
    assert.equal(saved.run.added, 1);
    return "One new reactor.";
  }
  assert.ok(names.includes("no_reply"), names.join(","));
  if (text.includes("side-marker")) {
    assert.match(text, /unmentioned reply/);
    return ["no_reply", {}];
  }
  if (text.includes("partner-marker")) {
    if (text.includes("partner-followup")) {
      assert.match(text, /Partner isolation verified/);
      assert.match(text, /unmentioned reply/);
      return "Partner thread continued.";
    }
    assert.ok(names.includes("partner__brand_research"));
    assert.ok(!names.some((n) => n.startsWith("tracker__")));
    assert.doesNotMatch(text, /tracker-marker/);
    return "Partner isolation verified.";
  }
  assert.match(text, /tracker-marker/);
  assert.doesNotMatch(text, /Help talent managers|partner-marker/);
  for (const name of basics) assert.ok(names.includes("tracker__" + name), names.join(","));
  assert.equal(names.includes("tracker__manage"), true, names.join(","));
  assert.ok(names.includes("tracker__people"));
  assert.ok(
    !names.some(
      (n) => n.startsWith("partner__") || ["read_file", "write_file", "bash"].includes(n),
    ),
  );
  if (text.includes("viewer-marker")) return "Member access verified.";
  if (!text.includes("followup-marker")) return "Tracker ready.";
  assert.match(text, /Tracker ready/);
  if (messages.at(-1).role !== "tool") return ["tracker__people", {}];
  const result = JSON.parse(messages.at(-1).content);
  assert.equal(result.total, 0);
  assert.deepEqual(result.people, []);
  return "No participants yet.";
}

const simulator = createServer(async (req, res) => {
  let body = "";
  for await (const chunk of req) body += chunk;
  const args = body.startsWith("{")
    ? JSON.parse(body)
    : Object.fromEntries(new URLSearchParams(body));
  if (req.url.startsWith("/api/chat.getPermalink?")) {
    const params = new URL(req.url, "http://localhost").searchParams;
    assert.equal(params.get("channel"), tracker);
    assert.equal(params.get("message_ts"), thread);
    return res.end(JSON.stringify({ ok: true, channel: tracker }));
  }
  if (analysisTrial && req.url === "/v1/ad-library/meta/search") {
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(JSON.stringify(page));
  }
  if (req.url === "/v1/web-answer") {
    webLookups++;
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(
      JSON.stringify({
        id: "fixture",
        query: args.query,
        answer: "device-makers-812",
        provider: "codex_cli",
        source_type: "search_results",
        model: "fixture",
        sources: [],
        searches: [],
        gaps: [],
        timings: { queue_ms: 0, agent_ms: 1, total_ms: 1 },
      }),
    );
  }
  if (req.url.startsWith("/v1/")) {
    try {
      return modelReply(args, res, respond(args));
    } catch (error) {
      failure ??= error;
      return modelReply(args, res, "Fixture error.");
    }
  }
  if (
    req.headers.authorization === "Bearer xoxb-tracker-fixture" &&
    /conversations\.(replies|history)/.test(req.url)
  )
    failure ??= Error("Tracker must not fetch Slack history");
  const ts = String(Date.now() / 1000);
  const method = req.url.split("/").pop();
  if (baseline && method === "chat.update" && args.markdown_text === "Baseline saved.") {
    refusedEdit = true;
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(JSON.stringify({ ok: false, error: "invalid_blocks" }));
  }
  if (revoked && method === "conversations.members" && posts.length) denied = true;
  const posted = progress.receive(method, args, ts);
  if (posted && (method === "chat.postMessage" || method === "chat.update"))
    posts.push({ ...posted, ts: posted.ts ?? ts, token: req.headers.authorization });
  res.writeHead(200, { "content-type": "application/json" });
  res.end(
    JSON.stringify({
      ok: true,
      members: denied ? [] : [user],
      ts,
      team_id: team,
      user_id: bot,
      bot_id: "B12345678",
      user: {
        id: user,
        team_id: team,
        name: "manager",
        profile: { display_name: "Manager" },
      },
      channel: args.channel || tracker,
      messages: [
        {
          type: "message",
          ts: thread,
          thread_ts: thread,
          user: "U99999999",
          bot_id: "B12345678",
          text: "excluded-message",
        },
      ],
      message: { ts, text: args.text || "" },
    }),
  );
});

async function send(
  channel,
  text,
  author = user,
  id = randomUUID(),
  key = secret,
  partnerApp = false,
  reply = false,
) {
  const timestamp = String(Math.floor((report ? Date.parse("2026-01-15T05:55:03Z") : Date.now()) / 1000));
  const body = JSON.stringify({
    type: "event_callback",
    team_id: team,
    api_app_id: "A12345678",
    event_id: id,
    event_time: Number(timestamp),
    authorizations: [{ team_id: team, user_id: bot, is_bot: true }],
    event: {
      type: reply ? "message" : "app_mention",
      channel_type: "channel",
      text: reply ? text : "<@" + bot + "> " + text,
      user: author,
      channel,
      team,
      ts: String(Date.now() / 1000),
      thread_ts: reply === "root" ? undefined : thread,
    },
  });
  const signature =
    "v0=" +
    createHmac("sha256", key)
      .update("v0:" + timestamp + ":" + body)
      .digest("hex");
  return fetch(root + (adwatch ? "/eve/v1/slack/adwatch" : partnerApp ? "/eve/v1/slack" : "/eve/v1/slack/tracker"), {
    method: "POST",
    body,
    headers: {
      "content-type": "application/json",
      "x-slack-request-timestamp": timestamp,
      "x-slack-signature": signature,
    },
  });
}
async function expectPost(child, index, channel, expected) {
  for (let i = 0; i < 200 && !failure && !posts[index] && child.exitCode === null; i++)
    await delay(150);
  if (failure) throw failure;
  assert.ok(posts[index], "Missing reply " + index);
  assert.equal(posts[index].channel, channel);
  assert.equal(posts[index].thread_ts, thread);
  assert.match(JSON.stringify(posts[index]), expected);
}

const work = mkdtempSync(join(tmpdir(), "tracker-slack-"));
let child;
try {
  const app = await fixtureApp(work);
  simulator.listen(0, "127.0.0.1");
  await once(simulator, "listening");
  const port = String(simulator.address().port);
  const base = "http://127.0.0.1:" + port;
  const env = {
    PATH: process.env.PATH,
    HOME: work,
    TMPDIR: work,
    MELON_WORLD: "local",
    MELON_WORKBENCH: "local",
    WORKFLOW_POSTGRES_URL: "",
    DISCOVERY_BASE_URL: base,
    MELON_CRAWL_URL: base,
    OPENAI_COMPATIBLE_BASE_URL: base + "/v1",
    OPENAI_COMPATIBLE_MODEL: "fixture",
    OPENAI_COMPATIBLE_CONTEXT_WINDOW: "256000",
    OPENAI_COMPATIBLE_API_KEY: "fixture",
    PORT: fixturePort,
    WORKFLOW_LOCAL_BASE_URL: root,
    NODE_OPTIONS: localRecoveryOptions({}),
    WORKFLOW_LOCAL_DATA_DIR: work,
    PARTNER_SLACK_BOT_TOKEN: "xoxb-local-simulation",
    PARTNER_SLACK_SIGNING_SECRET: partnerSecret,
    PARTNER_SIMULATOR_PORT: port,
    PARTNER_SLACK_TEAM: team,
    PARTNER_SLACK_CHANNELS: partner,
    PARTNER_SLACK_USERS: user,
    ...(adwatch ? {
      ADWATCH_SLACK_TEAM: team,
      ADWATCH_SLACK_CHANNELS: tracker,
      ADWATCH_SLACK_SIGNING_SECRET: "adwatch-fixture-only",
      ADWATCH_SLACK_BOT_TOKEN: "xoxb-adwatch-fixture",
      ADWATCH_SIMULATOR_PORT: port,
    } : {}),
    TRACKER_SLACK_TEAM: team,
    TRACKER_SLACK_CHANNELS: tracker + "," + other,
    TRACKER_SLACK_NOTIFY_CHANNEL: tracker,
    TRACKER_SLACK_BOT_TOKEN: "xoxb-tracker-fixture",
    TRACKER_SLACK_SIGNING_SECRET: secret,
    TRACKER_SIMULATOR_PORT: port,
  };
  if (analysisTrial) seed(work, team);
  if (discoveryTrial) {
    for (const k of ["MELON_CRAWL_URL", "WEB_TOOLS_PROVIDER", "CRAWL4AI_API_TOKEN", "AD_LIBRARY_PROVIDER"])
      if (process.env[k]) env[k] = process.env[k];
    assert.ok(process.env.MELON_CRAWL_URL, "Missing web provider");
  }
  if (liveAds) {
    const keys = ["OPENAI_COMPATIBLE_BASE_URL", "OPENAI_COMPATIBLE_MODEL", "OPENAI_COMPATIBLE_API_KEY"];
    if (!analysisTrial) keys.push("DISCOVERY_BASE_URL");
    for (const k of keys) {
      assert.ok(process.env[k], k);
      env[k] = process.env[k];
    }
  }
  if (report) {
    env.MONID_API_KEY = "fixture-only";
    env.TRACKER_MOCK_CLOCK = "create";
    env.NODE_OPTIONS += " --import=" + new URL("./tracker-clock.mjs", import.meta.url).href;
  }
  if (adwatch && scheduled) {
    env.MONID_API_KEY = "fixture-only";
    env.TRACKER_MOCK_CLOCK = "1";
    env.NODE_OPTIONS += " --import=" + new URL("./tracker-clock.mjs", import.meta.url).href;
    const db = new DatabaseSync(join(work, "workbench.sqlite"));
    db.exec("CREATE TABLE adwatch_data (scope TEXT, id TEXT, body TEXT, stamp BIGINT, lease TEXT, expires BIGINT DEFAULT 0, PRIMARY KEY(scope,id))");
    const save = db.prepare("INSERT INTO adwatch_data(scope,id,body,stamp) VALUES (?, ?, ?, 0)");
    const next = Date.parse("2026-01-15T06:00:00Z");
    const id = "scheduled-" + next;
    save.run("adwatch:"+team, "focus", JSON.stringify({body:"staffing buyers",revision:2}));
    save.run("adwatch:"+team, "settings", JSON.stringify({
      revision: 1, country: "US", watches: [{platform:"meta",kind:"keyword",value:"CRM"}],
      destination:tracker, schedule:{next,cron:"0 7 * * *",timezone:"Europe/Berlin"}
    }));
    save.run("adwatch:"+team, "run:"+id, JSON.stringify({
      id, coverage:[], ads:[], alerts:[], candidates:[], changes:[{kind:"observed",after:{id:"42",fields:{headline:"Import for free"}}}]
    }));
    db.close();
  } else if (scheduled) {
    env.TRACKER_MOCK_CLOCK = "1";
    const db = new DatabaseSync(join(work, "workbench.sqlite"));
    db.exec(
      "CREATE TABLE tracker_data (scope TEXT,kind TEXT,id TEXT,body TEXT NOT NULL, stamp BIGINT NOT NULL,PRIMARY KEY(scope,kind,id))",
    );
    db.prepare("INSERT INTO tracker_data VALUES(?, 'settings','active',?,0)").run(
      "installation",
      JSON.stringify({
        profiles: ["https://www.linkedin.com/in/fixture"],
        [onceOnly ? "once" : "schedule"]: {
          ...(onceOnly ? { at: "2026-01-15T07:00", origin: { team, channel: tracker, thread } } : { cron: "0 7 * * *" }),
          timezone: "Europe/Berlin",
          next: Date.parse("2026-01-15T06:00:00Z"),
        },
      }),
    );
    db.close();
    env.MONID_API_KEY = "fixture-only";
    env.NODE_OPTIONS += " --import=" + new URL("./tracker-clock.mjs", import.meta.url).href;
  }
  if (baseline) {
    env.MONID_API_KEY = "fixture-only";
    env.NODE_OPTIONS += " --import=" + new URL("./tracker-clock.mjs", import.meta.url).href;
  }
  child = spawn(process.execPath, [...app.args, "--port", env.PORT], {
    cwd: app.cwd,
    env,
    stdio: "inherit",
  });
  for (let i = 0; i < 60; i++) {
    assert.equal(child.exitCode, null, "Fixture backend failed");
    if (
      await fetch(root + "/api/catalog").then(
        (r) => r.ok,
        () => false,
      )
    )
      break;
    await delay(250);
  }
  async function verifyScheduledChat(id, pattern) {
    assert.ok(id, "Missing conversation reference");
    const headers = { origin: root, "x-melon-workbench": "dashboard" };
    const list = root + "/api/conversations?agent=linkedin-competitor-tracker";
    const chats = await fetch(list, { headers }).then(r => r.json());
    assert.deepEqual(chats.filter(c => c.scheduled).map(c => c.id), [id]);
    const url = root + "/api/conversations/" + id;
    assert.equal((await fetch(url)).status, 404);
    const chat = await fetch(url, { headers }).then(r => r.json());
    assert.equal(chat.scheduled, true);
    assert.equal(chat.control, undefined);
    assert.match(JSON.stringify(chat.messages), pattern);
    assert.ok(chat.messages.every(m => m.author === "agent"));
    for (const action of ["send", "stop", "resume"]) {
      const result = await fetch(url + "?action=" + action, { headers, method: "POST" });
      assert.equal(result.status, 404);
    }
    const activity = await fetch(url + "?activity=1", { headers }).then(r => r.json());
    assert.deepEqual(activity.agents[0].assignments, []);
    assert.ok(activity.agents[0].tools.length);
  }
  async function restartOffline() {
    child.kill("SIGTERM");
    await once(child, "exit");
    if (!liveAds) later(work);
    env.DISCOVERY_BASE_URL = "";
    thread = String(Date.now() / 1000);
    child = spawn(process.execPath, [...app.args, "--port", env.PORT], {
      cwd: app.cwd,
      env,
      stdio: "inherit",
    });
    for (let i = 0; i < 80; i++) {
      if (await fetch(root + "/api/catalog").then(r => r.ok, () => false)) return;
      await delay(250);
    }
    assert.fail("Offline fixture failed to restart");
  }
  if (analysisTrial && liveAds && process.argv.includes("--strategy")) {
    const { prepareStrategy } = await import("./fixtures/adwatch-analysis.mjs");
    await prepareStrategy(root);
    await restartOffline();
  }
  if (analysisTrial && !liveAds) {
    const ask = async (text, i, reply) => {
      assert.ok((await send(tracker, text, user, randomUUID(), "adwatch-fixture-only", false, reply)).ok);
      await expectPost(child, i, tracker, i ? /Report reopened/ : /Comparison saved/);
    };
    await ask("Explore staffing and compare before and after", 0, false);
    assert.equal(webLookups, 1);
    await verifyDocs(root);
    await restartOffline();
    await ask("Read saved report", 1, false);
    console.log("Verified fresh exploration, 1000 exported rows, script, stale save rejection and restart.");
  } else if (liveAds) {
    const { smoke } = analysisTrial
      ? await import("./fixtures/adwatch-analysis.mjs")
      : discoveryTrial
        ? await import("./fixtures/adwatch-discover.mjs")
        : await import("./fixtures/adwatch-live.mjs");
    await smoke(work, root, async (text, index) => {
      const first = posts.length;
      assert.ok((await send(tracker, text, user, randomUUID(), "adwatch-fixture-only", false, index > 0)).ok);
      const limit = discoveryTrial || analysisTrial ? 3600 : 1800;
      // Eve can deliver a progress reply while an independent research task is still running.
      let seen = first;
      for (let i = 0; i < limit && child.exitCode === null; i++) {
        await delay(250);
        if (posts.length === seen) continue;
        seen = posts.length;
        const post = posts.at(-1);
        assert.equal(post.token, "Bearer xoxb-adwatch-fixture");
        if (discoveryTrial && !index) {
          const report = await fetch(root + "/api/workspaces/competitor-ad-monitor?view=shared&file=discovery.md", {
            headers: { origin: root, "x-melon-workbench": "dashboard" },
          });
          if (!report.ok) {
            console.log("Interim reply before report", post.markdown_text || post.text);
            continue;
          }
        }
        return post.markdown_text || post.text;
      }
      assert.fail("Missing completed response");
    });
  } else if (adwatch && scheduled) {
    for (let i = 0; i < 120 && !posts.length && !failure; i++) await delay(250);
    if (failure) throw failure;
    assert.equal(posts.length, 1);
    assert.equal(posts[0].channel, tracker);
    assert.match(JSON.stringify(posts[0]), /One new ad observed/);
    console.log("Verified restricted ad monitor digest after restart.");
  } else if (adwatch) {
    const key = "adwatch-fixture-only";
    assert.equal((await send(tracker, "denied-marker")).ok, false);
    assert.ok((await send(tracker, "check ads", user, randomUUID(), key)).ok);
    await expectPost(child, 0, tracker, /Ad monitor ready/);
    assert.ok((await send(tracker, "ad-followup", user, randomUUID(), key, false, true)).ok);
    await expectPost(child, 1, tracker, /No watches yet/);
    assert.ok(posts.every((post) => post.token === "Bearer xoxb-adwatch-fixture"));
    console.log("Verified signed ad monitor mention, unmentioned reply and isolated tools.");
  } else if (baseline) {
    const headers = {
      origin: root,
      "x-melon-workbench": "dashboard",
      "content-type": "application/json",
    };
    const catalog = await fetch(root + "/api/catalog", { headers }).then((r) => r.json());
    const def = catalog.find((d) => d.id === "linkedin-competitor-tracker");
    assert.equal(def.channelOnly.channel, "Slack");
    assert.equal(def.workspace, true);
    assert.ok(def.hasStatus);
    assert.ok(!def.schedules?.length);
    assert.ok(catalog.every((d) => d === def || !d.schedules?.length));
    const status = () => fetch(root + "/api/catalog/" + def.id + "/status").then((r) => r.json());
    assert.equal((await status()).state, "No profiles yet");
    const tools = def.capabilities.map((t) => t.name);
    for (const name of ["tracker__people", "tracker__manage"])
      assert.ok(tools.includes(name), tools.join(","));
    const roles = (name) => def.capabilities.find((t) => t.name === name)?.roleIds?.slice().sort();
    for (const name of basics) assert.deepEqual(roles("tracker__" + name), ["coordinator"]);
    for (const name of [...basics, "workflow"])
      assert.deepEqual(roles(name), ["post_analyst", "web_researcher"]);
    assert.deepEqual(roles("remember"), ["post_analyst"]);
    assert.deepEqual(roles("read_post"), ["post_analyst"]);
    assert.ok(!tools.includes("web_fetch"));
    const interaction = def.capabilities.find((t) => t.name === "tracker__crawl_interact");
    assert.deepEqual(interaction?.roleIds, ["web_researcher"]);
    assert.ok(interaction.schema.properties.scripts);
    assert.match(JSON.stringify(interaction.schema.properties.actions), /click/);
    assert.match(JSON.stringify(interaction.schema.properties.actions), /evaluate/);
    const launch = await fetch(root + "/api/runs", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: crypto.randomUUID(), agent: def.id, input: def.example }),
    });
    assert.equal(launch.status, 422);
    assert.match(await launch.text(), /Slack/);
    assert.ok((await send(tracker, "tracker-marker monitor fixture")).ok);
    await expectPost(child, 0, tracker, /Baseline saved/);
    assert.ok(progress.updates.includes("◉ LinkedIn post analysis"));
    assert.ok(refusedEdit, "A rejected edit must fall back to Eve's normal reply");
    const active = await status();
    assert.equal(active.state, "Automatic checks off");
    assert.equal(active.tone, "warning");
    assert.match(active.detail, /one-time check/);
    assert.deepEqual(active.schedules, []);
    assert.equal(def.hasResults, true);
    assert.equal(def.sharedWorkspace, true);
    const resultsUrl = root + "/api/conversations?agent=" + def.id + "&results=1";
    assert.equal((await fetch(resultsUrl)).status, 404);
    const tables = [];
    for (const resource of def.resources.filter(r => !r.folder)) {
      const response = await fetch(resultsUrl + "&resource=" + resource.id, { headers });
      assert.match(response.headers.get("cache-control"), /no-store/);
      const [table] = await response.json();
      assert.equal(table.id, resource.id);
      tables.push(table);
    }
    assert.deepEqual(tables.map(t => [t.name, t.rows.length]), [["People", 1], ["Posts", 1], ["Watchlist", 1]]);
    assert.doesNotMatch(JSON.stringify(tables), /tracker-marker|Baseline saved/);
    const base = root + "/api/workspaces/" + def.id;
    const url = base + "?view=shared";
    const path = "monitoring-focus.md";
    const read = () => fetch(url + "&file=" + path, { headers }).then((r) => r.json());
    const save = (parent, body) =>
      fetch(url, { headers, method: "POST", body: JSON.stringify({ parent, body, path }) });
    assert.equal((await fetch(base)).status, 403);
    assert.equal((await fetch(base + "?view=CUNKNOWN", { headers })).status, 403);
    assert.equal((await fetch(url + "&file=other.md", { headers })).status, 404);
    const notes = { path: "notes/sources.md", body: "test".repeat(1100), parent: null };
    assert.equal((await fetch(url, { headers, method: "POST", body: JSON.stringify(notes) })).status, 200);
    assert.deepEqual(await fetch(url + "&q=sources", { headers }).then(r => r.json()), [{ path: notes.path }]);
    assert.equal((await fetch(url + "&file=../other.md", { headers })).status, 400);
    const { views, sharedView, defaultFile } = await fetch(base, { headers }).then((r) => r.json());
    assert.equal(sharedView, "shared");
    assert.equal(defaultFile, path);
    assert.deepEqual(
      views.map((v) => v.id),
      ["shared"],
    );
    assert.equal((await fetch(base + "?view=" + tracker, { headers })).status, 403);
    const original = await read();
    assert.equal((await save(original.revision, notes.body)).status, 413);
    assert.equal((await save(original.revision, "clinical devices")).status, 200);
    assert.equal((await save(original.revision, "stale")).status, 409);
    let index = 1;
    for (const action of ["set", "pause", "once", "cancel", "resume", "remove"]) {
      assert.ok((await send(tracker, "timing-" + action)).ok);
      await expectPost(child, index++, tracker, /Schedule updated/);
      if (action === "set") {
        assert.ok((await send(other, "shared-marker check shared data", viewer)).ok);
        await expectPost(child, index++, other, /Shared tracker verified/);
      }
      const current = await status();
      if (action === "once" || action === "cancel") {
        assert.equal(current.schedules[0].state, "paused");
        assert.equal(current.schedules.length, action === "once" ? 2 : 1);
        if (action === "once") assert.ok(current.schedules[1].at);
        continue;
      }
      assert.equal(
        current.state,
        action === "pause" ? "Automatic checks paused" : action === "remove" ? "Automatic checks off" : "Automatic checks active",
      );
      assert.deepEqual(current.items, active.items);
      assert.equal(current.tone, action === "set" || action === "resume" ? "positive" : "warning");
      if (action !== "remove") {
        assert.equal(current.schedules[0].state, action === "pause" ? "paused" : "active");
        assert.equal(current.schedules[0].name, "Check watchlist");
      }
      if (action === "pause") assert.equal(current.schedules[0].next, null);
      if (action === "remove") assert.deepEqual(current.schedules, []);
      assert.equal(!!current.schedules[0]?.next, action === "set" || action === "resume");
    }
    assert.equal(active.items[0].label, "fixture");
    assert.match(active.detail, /Last check/);
    assert.ok((await send(tracker, "remove-marker remove fixture", viewer)).ok);
    await expectPost(child, index, tracker, /Watchlist cleared/);
    assert.deepEqual((await status()).items, []);
    assert.ok((await send(tracker, "edit-focus-marker change focus")).ok);
    await expectPost(child, index + 1, tracker, /Focus saved/);
    assert.match((await read()).body, /Clinical affairs/);

    assert.deepEqual((await status()).items, []);
    assert.equal(def.dashboardChat, true);
    const list = root + "/api/conversations?agent=" + def.id;
    const post = (url, text, key = randomUUID(), auth = headers) =>
      fetch(url, { method: "POST", headers: auth, body: JSON.stringify({ key, text }) });
    const detail = id => root + "/api/conversations/" + id;
    const waitReply = async (id, reply) => {
      for (let n = 0; n < 80; n++) {
        if (failure) throw failure;
        const chat = await fetch(detail(id), { headers }).then(r => r.json());
        if (!chat.busy && chat.messages?.at(-1)?.text === reply) return chat;
        await delay(150);
      }
      assert.fail("Missing chat reply: " + reply);
    };
    // The list returns immediately while the host fills missing Slack subjects.
    let thread;
    for (let attempt = 0; attempt < 40 && !thread; attempt++) {
      if (failure) throw failure;
      const response = await fetch(list, { headers });
      assert.ok(response.ok);
      thread = (await response.json()).find(chat => chat.subject?.includes("monitor fixture"));
      if (!thread) await delay(150);
    }
    assert.ok(thread);
    const sendUrl = detail(thread.id) + "?action=send";
    assert.equal((await post(sendUrl, "denied-marker", randomUUID(), {})).status, 404);
    const count = posts.length;
    const continued = await post(sendUrl, "dashboard-marker continue thread");
    assert.equal(continued.status, 202, await continued.text());
    await expectPost(child, count, tracker, /Original thread continued/);
    const transcript = await waitReply(thread.id, "Original thread continued.");
    assert.equal(transcript.messages.at(-2).author, "operator");
    assert.equal((await post(list, "denied-marker", randomUUID(), {})).status, 404);
    const key = randomUUID();
    const started = await post(list, "dashboard-marker new", key);
    assert.equal(started.status, 202, started.ok ? "" : await started.text());
    const { id } = await started.json();
    assert.equal((await waitReply(id, "Dashboard started.")).source, "Dashboard");
    assert.equal((await post(list, "dashboard-marker new", key).then(r => r.json())).id, id);
    assert.equal((await post(detail(id) + "?action=send", "dashboard-marker follow up")).status, 202);
    const dashboard = await waitReply(id, "Dashboard continued.");
    assert.deepEqual(dashboard.messages.map(m => m.tool?.name ?? m.author),
      ["operator", "people", "agent", "operator", "agent"]);
    const lookup = dashboard.messages[1];
    assert.equal(lookup.author, "agent");
    assert.equal(lookup.text, "");
    assert.equal(lookup.tool.state, "completed");
    assert.ok(Object.keys(lookup.tool).every(k => ["name", "label", "state", "summary"].includes(k)));
    assert.equal(posts.length, count + 1);
    assert.ok((await send(tracker, "back-in-thread", user, randomUUID(), secret, false, true)).ok);
    await expectPost(child, count + 1, tracker, /Back in Slack/);
    const returned = await waitReply(thread.id, "Back in Slack.");
    assert.equal(returned.messages.at(-2).author, "participant");
    console.log("Verified dashboard-only chats and in-thread follow-ups.");
    console.log(
      "Verified watchlist, scheduling, dashboard and Slack focus edits and stale revision rejection.",
    );
  } else if (report) {
    assert.ok((await send(tracker, "create-report-fixture")).ok);
    await expectPost(child, 0, tracker, /Scheduled summary/);
    child.kill("SIGTERM");
    await once(child, "exit");
    env.TRACKER_MOCK_CLOCK = "1";
    child = spawn(process.execPath, [...app.args, "--port", env.PORT], { cwd: app.cwd, env, stdio: "inherit" });
    // No requests to the restarted server before its first scheduled report.
    for (let i = 0; i < 145 && posts.length < 2 && !denied && !failure; i++) await delay(250);
    if (failure) throw failure;
    if (revoked) {
      assert.ok(denied);
      await delay(1000);
    } else {
      assert.equal(posts.length, 2);
      assert.equal(posts[1].channel, tracker);
      assert.match(JSON.stringify(posts[1]), /No checks this week/);
    }
    const url = root + "/api/schedules/linkedin-competitor-tracker";
    const manage = async (action, data = {}, authorized = true) => fetch(url, {
      method: "POST",
      headers: authorized ? { origin: root, "x-melon-workbench": "dashboard", "content-type": "application/json" } : {},
      body: JSON.stringify({ action, ...data }),
    });
    assert.equal((await manage("list", {}, false)).status, 404);
    assert.equal((await manage("tick")).status, 404);
    const page = await (await manage("list")).json();
    assert.equal(page.data.length, 1);
    if (!revoked) {
      assert.equal(page.history[0]?.outcome, "dispatched");
      await verifyScheduledChat(page.history[0].conversationId, /No checks this week/);
    }
    const [{ name, state }] = page.data;
    assert.equal(state, revoked ? "inactive" : singleReport ? "completed" : "active");
    if (singleReport) assert.equal(posts[1].thread_ts, thread);
    if (revoked || singleReport) assert.equal(page.data[0].next, null);
    else assert.ok(Number.isFinite(page.data[0].next));
    assert.doesNotMatch(JSON.stringify(page), /saved-summary-fixture|principalId/);
    if (!singleReport) {
      assert.equal((await (await manage("disable", { name })).json()).state, "inactive");
      const edit = await (await manage("update", { name, expression: { type: "cron", cron: "30 9 * * 5", timezone: "Europe/Berlin" } })).json();
      assert.equal(edit.state, "inactive");
      assert.equal(edit.expression.cron, "30 9 * * 5");
      assert.equal((await (await manage("enable", { name })).json()).state, "active");
    }
    assert.equal(await (await manage("delete", { name })).json(), true);
    const removed = await (await manage("list")).json();
    assert.deepEqual(removed.data, []);
    if (!revoked) assert.equal(removed.history[0].conversationId, page.history[0].conversationId);
    assert.equal(posts.length, revoked ? 1 : 2);
    console.log(revoked ? "Verified revoked creator blocks delivery." : "Verified read-only delivery after cold restart and scoped dashboard controls.");
  } else if (scheduled) {
    for (let i = 0; i < 120 && !posts.length && !failure; i++) await delay(250);
    if (failure) throw failure;
    assert.equal(posts.length, 1);
    assert.deepEqual(progress.updates, []);
    assert.equal(posts[0].channel, tracker);
    assert.match(JSON.stringify(posts[0]), /One new reactor/);
    const headers = { origin: root, "x-melon-workbench": "dashboard" };
    const url = root + "/api/catalog/linkedin-competitor-tracker/status";
    const status = await fetch(url, { headers }).then(r => r.json());
    assert.equal((await fetch(url).then(r => r.json())).scheduleHistory[0].conversationId, undefined);
    await verifyScheduledChat(status.scheduleHistory[0].conversationId, /One new reactor/);
    if (onceOnly) assert.equal(posts[0].thread_ts, thread);
    console.log("Verified scheduled Slack digest, history link and read-only chat.");
  } else {
    assert.equal((await send(tracker, "denied-marker", user, randomUUID(), "invalid")).ok, false);
    assert.ok((await send("C99999999", "denied-marker")).ok);
    assert.ok((await send("D99999999", "denied-marker", "U99999999")).ok);
    assert.equal(
      (await send(tracker, "denied-marker", user, randomUUID(), partnerSecret)).ok,
      false,
    );
    assert.equal(
      (await send(partner, "denied-marker", user, randomUUID(), secret, true)).ok,
      false,
    );
    const reply = (text, isPartner = false, author = user, kind = true) =>
      send(
        tracker,
        text,
        author,
        randomUUID(),
        isPartner ? partnerSecret : secret,
        isPartner,
        kind,
      );
    await reply("denied-marker before subscription");
    const id = randomUUID();
    assert.ok((await send(tracker, "tracker-marker show watchlist", user, id)).ok);
    await expectPost(child, 0, tracker, /Tracker ready/);
    assert.ok((await send(tracker, "tracker-marker show watchlist", user, id)).ok);
    await reply("denied-marker top level", false, user, "root");
    assert.ok((await reply("followup-marker show people")).ok);
    await expectPost(child, 1, tracker, /No participants yet/);
    const list = root + "/api/conversations?agent=linkedin-competitor-tracker";
    const headers = { origin: root, "x-melon-workbench": "dashboard" };
    assert.deepEqual(await fetch(list).then((r) => r.json()), []);
    const chats = await fetch(list, { headers }).then((r) => r.json());
    assert.equal(chats.length, 1);
    assert.equal(chats[0].source, "Slack");
    const transcript = await fetch(root + "/api/conversations/" + chats[0].id, { headers }).then(
      (r) => r.json(),
    );
    assert.equal(transcript.agentId, "linkedin-competitor-tracker");
    assert.equal(transcript.workspaceView, "shared");
    assert.match(JSON.stringify(transcript.messages), /No participants yet/);
    assert.ok(
      (await send(partner, "partner-marker check access", user, randomUUID(), partnerSecret, true))
        .ok,
    );
    await expectPost(child, 2, partner, /Partner isolation verified/);
    assert.ok((await send(tracker, "viewer-marker show watchlist", viewer)).ok);
    await expectPost(child, 3, tracker, /Member access verified/);
    assert.equal(posts[0].token, "Bearer xoxb-tracker-fixture");
    assert.equal(posts[2].token, "Bearer xoxb-local-simulation");
    await reply("denied-marker unauthorized user", true, viewer);
    await reply("partner-followup", true);
    await expectPost(child, 4, partner, /Partner thread continued/);
    await reply("Thanks!");
    await reply("side-marker thanks, Patrick");
    for (let i = 0; i < 50 && calls < 7 && !failure; i++) await delay(100);
    await delay(500);
    if (failure) throw failure;
    assert.equal(calls, 7);
    assert.equal(posts.length, 5, "no_reply must leave the thread quiet");
    // Partner permits conversation outside file-enabled channels. Tracker remains restricted.
    const chatOnly = "C55555555";
    await send(chatOnly, "partner-marker", user, randomUUID(), partnerSecret, true);
    await expectPost(child, 5, chatOnly, /Partner isolation verified/);
    await send(chatOnly, "partner-followup", user, randomUUID(), partnerSecret, true, true);
    await expectPost(child, 6, chatOnly, /Partner thread continued/);
    assert.ok((await send(other, "web-fixture propose a focus from our site")).ok);
    await expectPost(child, 7, other, /Focus proposed/);
    assert.ok(
      (await send(other, "web-followup refine that focus", user, randomUUID(), secret, false, true))
        .ok,
    );
    await expectPost(child, 8, other, /Follow-up verified/);
    assert.ok(
      (
        await send(
          other,
          "confirm-web-focus save that focus",
          user,
          randomUUID(),
          secret,
          false,
          true,
        )
      ).ok,
    );
    await expectPost(child, 9, other, /Website focus saved/);
    assert.equal(webLookups, 1);
    assert.ok(progress.updates.includes("◉ Website research"), JSON.stringify(progress.updates));
    assert.ok(progress.updates.some(text => text.includes("✓ Website research")), JSON.stringify(progress.updates));
    assert.doesNotMatch(progress.updates.join(" "), /web-fixture|example.com|tracker__|device-makers/);
    assert.equal(progress.cards.size, 0);
    const researchChats = await fetch(list, { headers }).then(r => r.json());
    const activity = await fetch(root + "/api/conversations/" + researchChats[0].id + "?activity=1", { headers }).then(r => r.json());
    assert.deepEqual(activity.agents[0].assignments, []);
    assert.ok(activity.agents[0].tools.some(t => t.delegation && t.name === "web_researcher"));
    const tools = activity.agents.flatMap(agent => agent.tools);
    assert.match(tools.find(t => t.name === "web_researcher").request, /example.com/);
    const answer = tools.find(t => t.name === "web_answer");
    assert.match(answer.request, /example.com target audience/);
    assert.match(answer.result, /device-makers-812/);
    console.log("Verified web research, Code Mode, sandbox file reuse and same-task continuation.");
    console.log(
      "Verified tracker mention, denied events, thread query, duplicate and Brand Partner isolation.",
    );
  }
} finally {
  if (child && child.exitCode === null) {
    child.kill("SIGTERM");
    await Promise.race([once(child, "exit"), delay(5000, undefined, { ref: false })]);
    if (child.exitCode === null && !child.signalCode) child.kill("SIGKILL");
  }
  simulator.close();
  rmSync(work, { force: true, recursive: true, maxRetries: 5 });
}
