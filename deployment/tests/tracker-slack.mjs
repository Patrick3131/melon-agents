// Run with node deployment/tests/tracker-slack.mjs after building the backend.
// Exercise both installed agents through Eve's signed webhook on loopback.
import { DatabaseSync } from "node:sqlite";
import { modelReply } from "../../scripts/fixture-response.mjs";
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
const root = "http://127.0.0.1:3335";
const thread = String(Date.now() / 1000);
const posts = [];
const baseline = process.argv.includes("--baseline");
const scheduled = process.argv.includes("--scheduled");
let analysisRequest;
let failure,
  calls = 0;
function respond({ messages, tools }) {
  calls++;
  const names = tools.map((t) => t.function.name);
  const text = JSON.stringify(messages);
  assert.doesNotMatch(text, /denied-marker|excluded-message/);
  if (baseline) {
    if (text.includes("analysis-fixture") && !names.includes("tracker__manage")) {
      assert.ok(analysisRequest);
      assert.ok(names.includes("tracker__remember"), names.join(","));
      assert.ok(
        !names.some((n) =>
          ["no_reply", "bash", "read_file", "tracker__manage", "tracker__people"].includes(n),
        ),
      );
      if (messages.at(-1).role !== "tool") return ["tracker__remember", analysisRequest];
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
      assert.equal(result.schedule.cron, "0 9 * * 1-5");
      assert.equal(result.notificationChannel, tracker);
      return "Shared tracker verified.";
    }
    if (text.includes("edit-focus-marker")) {
      if (messages.at(-1).role !== "tool") return ["tracker__people", { statusOnly: true }];
      const result = JSON.parse(messages.at(-1).content);
      if (result.focusRevision) {
        assert.ok(result.lastCheck);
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
    const action = [...text.matchAll(/timing-(set|pause|resume|remove)/g)].at(-1)?.[1];
    if (action && !text.includes("remove-marker")) {
      if (messages.at(-1).role !== "tool")
        return ["tracker__schedule", { action, cron: "0 9 * * 1-5", timezone: "Europe/Berlin" }];
      const result = JSON.parse(messages.at(-1).content);
      assert.equal(result.schedule?.cron, action === "remove" ? undefined : "0 9 * * 1-5");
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
    analysisRequest = { url, revision, analysis: "Clinical evaluation topic" };
    assert.ok(names.includes("tracker__post_analyst"), names.join(","));
    return [
      "tracker__post_analyst",
      { message: "analysis-fixture " + JSON.stringify(analysisRequest) },
    ];
  }
  if (scheduled) {
    assert.match(text, /scheduled-\d+/);
    assert.ok(!names.includes("tracker__manage"));
    assert.ok(!names.includes("tracker__schedule"));
    assert.ok(!names.includes("tracker__focus"));
    assert.ok(names.includes("tracker__people"), names.join(","));
    if (messages.at(-1).role !== "tool") return ["tracker__people", {}];
    const saved = JSON.parse(messages.at(-1).content);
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
  if (req.url.endsWith("chat.postMessage"))
    posts.push({ ...args, ts, token: req.headers.authorization });
  res.writeHead(200, { "content-type": "application/json" });
  res.end(
    JSON.stringify({
      ok: true,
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
  const timestamp = String(Math.floor(Date.now() / 1000));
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
  return fetch(root + (partnerApp ? "/eve/v1/slack" : "/eve/v1/slack/tracker"), {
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
    OPENAI_COMPATIBLE_BASE_URL: base + "/v1",
    OPENAI_COMPATIBLE_MODEL: "fixture",
    OPENAI_COMPATIBLE_CONTEXT_WINDOW: "256000",
    OPENAI_COMPATIBLE_API_KEY: "fixture",
    PORT: "3335",
    WORKFLOW_LOCAL_BASE_URL: root,
    NODE_OPTIONS: localRecoveryOptions({}),
    WORKFLOW_LOCAL_DATA_DIR: work,
    PARTNER_SLACK_BOT_TOKEN: "xoxb-local-simulation",
    PARTNER_SLACK_SIGNING_SECRET: partnerSecret,
    PARTNER_SIMULATOR_PORT: port,
    PARTNER_SLACK_TEAM: team,
    PARTNER_SLACK_CHANNELS: partner,
    PARTNER_SLACK_USERS: user,
    TRACKER_SLACK_TEAM: team,
    TRACKER_SLACK_CHANNELS: tracker + "," + other,
    TRACKER_SLACK_NOTIFY_CHANNEL: tracker,
    TRACKER_SLACK_BOT_TOKEN: "xoxb-tracker-fixture",
    TRACKER_SLACK_SIGNING_SECRET: secret,
    TRACKER_SIMULATOR_PORT: port,
  };
  if (scheduled) {
    env.TRACKER_MOCK_CLOCK = "1";
    const db = new DatabaseSync(join(work, "workbench.sqlite"));
    db.exec(
      "CREATE TABLE tracker_data (scope TEXT,kind TEXT,id TEXT,body TEXT NOT NULL, stamp BIGINT NOT NULL,PRIMARY KEY(scope,kind,id))",
    );
    db.prepare("INSERT INTO tracker_data VALUES(?, 'settings','active',?,0)").run(
      "installation",
      JSON.stringify({
        profiles: ["https://www.linkedin.com/in/fixture"],
        schedule: {
          cron: "0 7 * * *",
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
  if (baseline) {
    const catalog = await fetch(root + "/api/catalog").then((r) => r.json());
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
    assert.ok(!tools.includes("bash"));
    const launch = await fetch(root + "/api/runs", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: crypto.randomUUID(), agent: def.id, input: def.example }),
    });
    assert.equal(launch.status, 422);
    assert.match(await launch.text(), /Slack/);
    assert.ok((await send(tracker, "tracker-marker monitor fixture")).ok);
    await expectPost(child, 0, tracker, /Baseline saved/);
    const active = await status();
    assert.equal(active.state, "Manual only");
    assert.deepEqual(active.schedules, []);
    const headers = {
      origin: root,
      "x-melon-workbench": "dashboard",
      "content-type": "application/json",
    };
    const base = root + "/api/workspaces/" + def.id;
    const url = base + "?view=shared";
    const path = "monitoring-focus.md";
    const read = () => fetch(url + "&file=" + path, { headers }).then((r) => r.json());
    const save = (parent, body) =>
      fetch(url, { headers, method: "POST", body: JSON.stringify({ parent, body, path }) });
    assert.equal((await fetch(base)).status, 403);
    assert.equal((await fetch(base + "?view=CUNKNOWN", { headers })).status, 403);
    assert.equal((await fetch(url + "&file=other.md", { headers })).status, 403);
    const { views, sharedView } = await fetch(base, { headers }).then((r) => r.json());
    assert.equal(sharedView, "shared");
    assert.deepEqual(
      views.map((v) => v.id),
      ["shared"],
    );
    assert.equal((await fetch(base + "?view=" + tracker, { headers })).status, 403);
    const original = await read();
    assert.equal((await save(original.revision, "clinical devices")).status, 200);
    assert.equal((await save(original.revision, "stale")).status, 409);
    let index = 1;
    for (const action of ["set", "pause", "resume", "remove"]) {
      assert.ok((await send(tracker, "timing-" + action)).ok);
      await expectPost(child, index++, tracker, /Schedule updated/);
      if (action === "set") {
        assert.ok((await send(other, "shared-marker check shared data", viewer)).ok);
        await expectPost(child, index++, other, /Shared tracker verified/);
      }
      const current = await status();
      assert.equal(
        current.state,
        action === "pause" ? "Paused" : action === "remove" ? "Manual only" : "Monitoring",
      );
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
    console.log(
      "Verified watchlist, scheduling, dashboard and Slack focus edits and stale revision rejection.",
    );
  } else if (scheduled) {
    for (let i = 0; i < 120 && !posts.length && !failure; i++) await delay(250);
    if (failure) throw failure;
    assert.equal(posts.length, 1);
    assert.equal(posts[0].channel, tracker);
    assert.match(JSON.stringify(posts[0]), /One new reactor/);
    console.log("Verified scheduled proactive Slack digest with a synthetic reaction.");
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
