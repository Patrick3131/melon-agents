import { slackProgress } from "../../../deployment/tests/fixtures/slack-progress.mjs";
import { modelReply } from "../../../deployment/tests/fixtures/model-response.mjs";
import { localRecoveryOptions } from "../../../apps/backend/scripts/local-recovery.mjs";
import { fixtureApp } from "../../../apps/backend/scripts/fixture-app.mjs";
import { createServer } from "node:http";
import { createHmac, randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// All Slack traffic terminates on loopback with synthetic credentials.
// The configured model still handles real turns.
const posts = [];
const progress = slackProgress();
const scripted = process.argv.includes("--scripted");
let task,
  cancelled,
  failure,
  calls = 0,
  children = 0;
const started = new Set();
const cancellingStudy = Promise.withResolvers();
const phaseCalls = new Map();
const markers = [
  "first-study-marker",
  "continued-study-marker",
  "new-speaker-marker",
];
let wrote = false;
let searchTool;
function respond({ messages, tools }) {
  calls++;
  const names = tools.map((t) => t.function.name);
  const text = JSON.stringify(messages);
  const last = String(messages.at(-1).content);
  const phase = posts.length;
  const count = (phaseCalls.get(phase) ?? 0) + 1;
  phaseCalls.set(phase, count);
  assert.ok(count <= 14, "Unexpected fixture loop in phase " + phase);
  const root = names.includes("partner__brand_research");
  assert.ok(!names.includes("partner__research_partnership"));
  assert.equal(names.includes("partner__web_answer"), !root);
  assert.ok(!names.includes("partner__web_search_searxng"));
  assert.equal(names.includes("workflow"), !root, "Only researchers use Code Mode");
  if (root) {
    for (const name of ["brand_research", "creator_research", "contact_research"])
      assert.ok(names.includes("partner__" + name), name);
    for (const name of ["youtube_search", "youtube_channel", "social_profile", "ad_library"])
      assert.ok(!names.includes("partner__" + name), name);
  } else {
    searchTool ??= tools.find(t => t.function.name === "partner__youtube_search")?.function;
  }
  console.log(
    phase,
    root ? "Coordinator" : "Specialist",
    names.join(),
    last.slice(0, 120),
  );
  assert.doesNotMatch(text, /excluded-message/);
  assert.ok(!names.includes("partner__private_context") && !names.includes("partner__save_creator"));
  if (phase >= 11) {
    assert.ok(root);
    assert.ok(!names.includes("partner__roster"));
    assert.match(text, /roster\.md/);
    const roster = "documents/roster.md";
    const profile = "documents/creators/tinyloaves.md";
    if (!started.has(phase)) {
      started.add(phase);
      if (phase === 11) return ["bash", { command:
        `mkdir -p documents/creators && echo '# Tess' > ${profile} && echo '[Tess](creators/tinyloaves.md)' > ${roster} && cat ${roster}` }];
      return ["read_file", { filePath: roster }];
    }
    if (phase === 13 && started.has("removed")) {
      assert.match(last, /# Tess/);
      assert.doesNotMatch(last, /tinyloaves.md/);
      return "Roster removal confirmed.";
    }
    assert.equal(last.split("[Tess]").length, 2);
    if (phase === 13) {
      started.add("removed");
      return ["bash", { command: `echo '# Roster' > ${roster} && cat ${roster} ${profile}` }];
    }
    return "Roster entry verified.";
  }
  if (phase === 10) return "DM inspection ready.";
  if (phase === 9) {
    if (!started.has(phase)) {
      started.add(phase);
      return ["read_file", { filePath: "documents/brands/example.com.md" }];
    }
    assert.match(last, /Sarah pitched Laura, buyer-followup-731/);
    assert.match(last, /meeting-update-812/);
    assert.doesNotMatch(text, /private-dm-marker/);
    return "Shared outreach confirmed.";
  }
  if (phase === 8) {
    assert.ok(root);
    for (const tool of ["read_file", "bash", "write_file", "edit_file", "glob", "grep"])
      assert.ok(names.includes(tool), tool);
    assert.ok(!names.includes("partner__roster"));
    assert.doesNotMatch(text, /first-study-marker|contact-marker/);
    if (!started.has(phase)) {
      started.add(phase);
      return ["read_file", { filePath: "documents/brands/example.com.md" }];
    }
    if (!started.has("dm-update")) {
      assert.match(last, /buyer-followup-731/);
      started.add("dm-update");
      return ["bash", { command: "echo meeting-update-812 >> documents/brands/example.com.md && tail -1 documents/brands/example.com.md" }];
    }
    assert.match(last, /meeting-update-812/);
    return "Shared note available.";
  }
  for (const name of ["bash", "read_file", "write_file", "edit_file", "glob", "grep"]) {
    assert.deepEqual(names.filter(n => n.split("__").at(-1) === name), [root ? name : "partner__" + name]);
  }
  for (const tool of ["partner__crawl", "partner__crawl_read", "partner__crawl_interact"])
    assert.equal(names.includes(tool), !root, tool);
  assert.equal(names.includes("partner__verify_email"), phase === 7 && !root);
  assert.equal(names.includes("partner__contact_enrichment"), phase === 7 && !root);
  if (phase === 7 && root) {
    if (!started.has(phase)) {
      started.add(phase);
      return ["partner__contact_research", { message: "Who manages creator partnerships at example.com in Germany?" }];
    }
    if (!text.includes("contact-marker")) return ["eve__task_wait", {}];
    return "Contact lookup complete.";
  }
  if (phase >= 5 && root) {
    if (phase === 6 && !started.has("expired")) {
      started.add("expired");
      assert.ok(cancelled);
      return ["partner__brand_research", { message: "Continue the campaign check.", taskId: cancelled }];
    }
    if (phase === 6 && !started.has(phase)) assert.match(last, /unknown.task|not found|no longer|ended/i);
    if (!started.has(phase)) {
      started.add(phase);
      return ["partner__brand_research", { message: "Research the example.com campaign timeline in the US." }];
    }
    if (phase === 5) {
      if (!started.has("before-cancel")) {
        started.add("before-cancel");
        return ["read_file", { filePath: "documents/brands/example.com.md" }];
      }
      if (!started.has("cancel")) {
        const taskId = text.match(/partner__brand_research-[a-z0-9]+/i)?.[0];
        assert.ok(taskId);
        cancelled = taskId;
        started.add("cancel");
        return ["eve__task_cancel", { taskId }];
      }
      assert.equal(children, 6);
      return "Study stopped.";
    }
    if (!text.includes("after-cancel-marker")) {
      assert.doesNotMatch(last, /error|failed|unknown_task/i);
      return ["eve__task_wait", {}];
    }
    return "Resumed after cancellation.";
  }
  if (phase === 4) {
    assert.doesNotMatch(text, /excluded-creator/);
    if (root) {
      if (!started.has("roster")) {
        started.add("roster");
        return ["partner__roster", { list: "trail", brand: "example.com" }];
      }
      for (const creator of ["river-demo", "sky-demo"]) {
        assert.ok(text.includes(creator));
        if (!started.has(creator)) {
          started.add(creator);
          return ["partner__creator_research", { message: "Compare trail demos by " + creator }];
        }
      }
      if (!text.includes("roster-marker-river-demo") || !text.includes("roster-marker-sky-demo"))
        return ["eve__task_wait", {}];
      assert.match(text, /river-demo/);
      assert.match(text, /sky-demo/);
      return "Roster comparison complete.";
    }
    assert.notEqual(text.includes("river-demo"), text.includes("sky-demo"));
  }
  if (!root) {
    if (phase === 7) {
      if (!started.has("verification")) {
        started.add("verification");
        return ["partner__verify_email", { email: "partnerships@example.com" }];
      }
      assert.match(text, /Find the exact address in public research evidence first/);
    }
    if (phase === 0) {
      if (!started.has("answer")) {
        started.add("answer");
        return ["partner__web_answer", { query: "fahrradtaschen in DE" }];
      }
      assert.match(text, /linkless-answer-marker/);
      assert.doesNotMatch(text, /web_answer: no public results/);
      if (!started.has("transcript")) {
        started.add("transcript");
        return ["partner__youtube_transcript", { video_id: "abcdefghijk" }];
      }
      if (!started.has("extract")) {
        const path = last.match(/\/tmp\/\.eve\/tool-results\/[a-zA-Z0-9_.-]+\.json/)?.[0];
        assert.ok(path, last.slice(0, 250));
        assert.doesNotMatch(last, /transcript-tail-812/);
        started.add("extract");
        return ["partner__bash", {
          command: `mkdir -p documents/research && jq -r '.transcript.text' ${path} | tail -n 1 > documents/research/clip.md && cat documents/research/clip.md`,
        }];
      }
      assert.match(text, /transcript-tail-812/);
      if (!started.has("workflow-evidence")) {
        started.add("workflow-evidence");
        return ["workflow", { js: `const data = await tools.partner__youtube_transcript({video_id:"abcdefghijk", format:"segments"});
          const segment = data.transcript.segments[0];
          const ads = await tools.partner__ad_library({platform:"meta",keyword:"fahrradtaschen",country:"DE"});
          const post = await tools.partner__social_post({shortcode:"DfSl0YxhJiA"});
          const content = [ads.sources[0],post.sources[0]].map(row => JSON.stringify(row)).join("\\n");
          await tools.partner__write_file({filePath:"documents/research/signals.jsonl",content});
          await tools.partner__write_file({filePath:"documents/research/segments.jsonl",content:JSON.stringify(segment)});
          return segment.start_ms;` }];
      }
      assert.match(text, /12817/);
    }
    if (!wrote) {
      wrote = true;
      return ["partner__bash", { command: "mkdir -p documents/brands && printf '# Example\\n' > documents/brands/example.com.md" }];
    }
    if (phase < 3) assert.match(text, /fahrradtaschen/);
    ++children;
    const refreshed = phase === 1 && started.has("refresh");
    if (refreshed) assert.doesNotMatch(text, /first-study-marker|continued-study-marker/);
    else if (phase === 1) assert.match(text, /first-study-marker/);
    if (phase === 2)
      assert.doesNotMatch(text, /first-study-marker|continued-study-marker/);
    if (phase === 4) return "roster-marker-" + (text.includes("river-demo") ? "river-demo" : "sky-demo");
    if (phase === 6) return "after-cancel-marker";
    if (phase === 7) return "contact-marker";
    return refreshed ? "fresh-market-marker" : markers[phase];
  }
  if (phase === 3) {
    assert.doesNotMatch(text, /first-study-marker|continued-study-marker/);
    assert.match(text, /Earlier Slack replies could not be loaded/);
    if (!started.has(phase)) {
      started.add(phase);
      return ["read_file", { filePath: "documents/brands/example.com.md" }];
    }
    if (!started.has("saved-clip")) {
      assert.match(last, /buyer-followup-731/);
      assert.match(last, /dashboard-edit-935/);
      started.add("saved-clip");
      return ["bash", { command: "cat documents/research/clip.md documents/research/segments.jsonl documents/research/signals.jsonl" }];
    }
    assert.match(last, /transcript-tail-812/);
    assert.match(last, /segment-marker/);
    assert.match(last, /post-marker/);
    assert.match(last, /ad-marker/);
    return "Cold recovery succeeded.";
  }
  assert.match(text, /authorized-correction/);
  if (phase === 2 && !started.has("probe")) {
    started.add("probe");
    return ["partner__brand_research", { message: "fahrradtaschen cross-speaker probe", taskId: task }];
  }
  if (!started.has(phase)) {
    started.add(phase);
    if (phase === 1) assert.ok(task);
    return ["partner__brand_research", {
      message: phase === 1 ? "Follow up on fahrradtaschen in DE" : "Research fahrradtaschen in DE",
      ...(phase === 1 ? { taskId: task } : {}),
    }];
  }
  task ??= text.match(/partner__brand_research-[a-z0-9]+/i)?.[0];
  // The rejected cross-speaker probe can settle after the fresh researcher.
  // Wait for both before the Slack reply advances the scripted conversation.
  if (phase === 2 && last.includes('status="working"')) return ["eve__task_wait", {}];
  if (!text.includes(markers[phase])) {
    assert.doesNotMatch(last, /error|failed/i);
    return ["eve__task_wait", {}];
  }
  if (phase === 0 && !started.has("record")) {
    started.add("record");
    return ["bash", { command: "printf '## Outreach\\n- Sarah pitched Laura, buyer-followup-731\\n' >> documents/brands/example.com.md" }];
  }
  if (phase === 1) {
    if (!started.has("refresh")) {
      started.add("refresh");
      return ["partner__brand_research", { message: "Fresh check of fahrradtaschen in DE" }];
    }
    if (!text.includes("fresh-market-marker")) return ["eve__task_wait", {}];
  }
  return phase === 2
    ? "Second speaker checked."
    : phase
      ? "What is the usage period?"
      : "Please paste the brief.";
}
const team = "T12345678",
  channel = "C12345678",
  dm = "D12345678",
  user = "U12345678",
  bot = "UBOT12345";
const server = createServer(async (req, res) => {
  let body = "";
  for await (const chunk of req) body += chunk;
  const args = body.startsWith("{")
    ? JSON.parse(body)
    : Object.fromEntries(new URLSearchParams(body));
  if (scripted && req.url === "/v1/ad-library/meta/search") {
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(JSON.stringify({
      id: "fixture", provider: "meta_ad_library", mode: "keyword", query: "fahrradtaschen",
      country: "DE", active_only: true, pages: [], resolved_page: null, failed_pages: [],
      ads: [{ archive_id: "101", page_id: "2", page_name: "Rainwheel", active: true,
        body: "ad-marker", landing_url: "https://rainwheel.example/bag" }],
      truncation: [], partial: false, truncated: false, complete: true,
      timings: { queue_ms: 0, upstream_ms: 1, total_ms: 1 },
    }));
  }
  if (scripted && req.url === "/v1/social/post") {
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(JSON.stringify({
      id: "fixture", platform: "instagram", observed_at: "2026-11-05T11:00:00Z",
      post: {
        id: "987654321", shortcode: "DfSl0YxhJiA", url: "https://www.instagram.com/p/DfSl0YxhJiA/",
        author: { id: "555", username: "test_author" }, coauthors: [], caption: "post-marker",
        accessibility_caption: null, published_at: "2026-11-01T10:00:00Z", content_type: "image",
        product_type: null, thumbnail: null, video: null, carousel: [], like_count: 31,
        comment_count: 4, view_count: null, play_count: null, like_counts_hidden: false,
        is_paid_partnership: true,
      }, timings: { queue_ms: 1, upstream_ms: 900, total_ms: 902 },
    }));
  }
  if (scripted && req.url === "/v1/youtube/transcript") {
    const timed = args.format === "segments";
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(JSON.stringify({
      video_id: args.video_id, title: "Test", channel: "Test", channel_id: null, duration_s: 25,
      language: "de", language_kind: "manual", available_languages: ["de"],
      segments: timed ? [{ start_ms: 12817, duration_ms: 300, text: "segment-marker" }] : [],
      text: timed ? null : "ü".repeat(14000) + "\ntranscript-tail-812", truncated: false, cached: false,
    }));
  }
  if (scripted && req.url === "/v1/web-answer") {
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(JSON.stringify({
      id: "fixture", query: args.query, answer: "linkless-answer-marker",
      provider: "codex_cli", source_type: "search_results", model: "fixture",
      sources: [], searches: [], gaps: [], timings: { queue_ms: 0, agent_ms: 1, total_ms: 1 },
    }));
  }
  if (scripted && req.url.startsWith("/v1/")) {
    try {
      if (posts.length === 14) {
        if (JSON.stringify(args.messages).includes("dashboard operator resumed")) {
          assert.match(JSON.stringify(args.messages), /checkpoint-812/);
          return modelReply(args, res, "Resumed from checkpoint.");
        }
        await delay(5000);
        if (res.destroyed) return;
        return modelReply(args, res, "Should have stopped.");
      }
      // Inspect the parent while the first researcher is waiting for its model.
      if (!posts.length && !started.has("answer") &&
          args.tools.some(t => t.function.name === "partner__web_answer")) {
        const description = name => args.tools.find(t => t.function.name === "partner__" + name)?.function.description;
        assert.match(description("social_profile"), /identity and counts/);
        assert.match(description("social_profile_posts"), /pinned posts/);
        assert.match(description("crawl"), /Use deepCrawl only/);
        const headers = { origin: root, "x-melon-workbench": "dashboard" };
        const [row] = await fetch(root + "/api/conversations?agent=brand-partner", { headers }).then(r => r.json());
        const activity = await fetch(root + "/api/conversations/" + row.id + "?activity=1", { headers }).then(r => r.json());
        const call = activity.agents[0].tools.find(t => t.name === "brand_research");
        assert.equal(call.status, "running");
        assert.equal(call.request, "Research fahrradtaschen in DE");
        assert.equal(call.result, undefined);
      }
      if (
        posts.length === 5 &&
        args.tools.some((t) => t.function.name === "partner__web_answer")
      ) {
        cancellingStudy.resolve();
        await delay(6000);
        if (res.destroyed) return;
      }
      if (posts.length === 5 && started.has(5) && !started.has("cancel")) {
        // Give Eve a step to record the child before testing retention after cancellation.
        await Promise.race([cancellingStudy.promise, delay(5000)]);
      }
      return modelReply(args, res, respond(args));
    } catch (error) {
      console.error(error.message.slice(0,200), error.stack.split("\n").find(l=>l.includes("respond(")));
      failure ??= error;
      return modelReply(args, res, "Fixture error");
    }
  }
  const method = req.url.split("/").pop();
  if (scripted && method === "conversations.replies" && posts.length === 3) {
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(JSON.stringify({ ok: false, error: "missing_scope" }));
  }
  const ts = String(Date.now() / 1000);
  const posted = progress.receive(method, args, ts);
  if (
    posted && (method === "chat.postMessage" || method === "chat.update") &&
    (!scripted ||
      /paste the brief|usage period|Second speaker checked|Cold recovery succeeded|Roster comparison complete|Study stopped|Resumed after cancellation|Contact lookup complete|Shared outreach confirmed|Shared note available|DM inspection ready|Roster entry verified|Roster removal confirmed|Resumed from checkpoint|Should have stopped/.test(
        JSON.stringify(args),
      ))
  ) {
    posts.push({
      ...posted,
      text: args.text || args.markdown_text || JSON.stringify(args.blocks),
    });
  }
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
      channel: args.channel || channel,
      messages:
        scripted && method === "conversations.replies"
          ? [
              {
                type: "message",
                ts: thread,
                thread_ts: thread,
                user,
                text: "authorized-correction",
              },
              {
                type: "message",
                ts: String(Number(thread) + 0.001),
                thread_ts: thread,
                user: "U99999999",
                text: "excluded-message",
              },
            ]
          : [],
      message: { ts, text: args.text || "" },
    }),
  );
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const port = String(server.address().port);
const work = mkdtempSync(join(tmpdir(), "partner-slack-"));
const secret = "local-simulation-only";
const root = "http://127.0.0.1:3334";
const env = {
  ...process.env,
  MELON_WORLD: "local",
  MELON_WORKBENCH: "local",
  WORKFLOW_POSTGRES_URL: "",
  ...(scripted
    ? {
        DISCOVERY_BASE_URL: "http://127.0.0.1:" + port,
        OPENAI_COMPATIBLE_BASE_URL: "http://127.0.0.1:" + port + "/v1",
        OPENAI_COMPATIBLE_MODEL: "fixture",
        OPENAI_COMPATIBLE_CONTEXT_WINDOW: "256000",
        OPENAI_COMPATIBLE_API_KEY: "fixture",
        MELON_CRAWL_URL: "https://crawler.example",
        HUNTER_API_KEY: "fixture-hunter",
        CHEAP_VERIFIER_API_KEY: "fixture-verifier",
      }
    : {}),
  PORT: "3334",
  WORKFLOW_LOCAL_BASE_URL: root,
  NODE_OPTIONS: localRecoveryOptions(process.env),
  WORKFLOW_LOCAL_DATA_DIR: work,
  PARTNER_SLACK_APP_TOKEN: "",
  TRACKER_SLACK_BOT_TOKEN: "",
  PARTNER_ROSTERS: scripted ? JSON.stringify({ [channel]: ["trail"] }) : "{}",
  PARTNER_SLACK_BOT_TOKEN: "xoxb-local-simulation",
  PARTNER_SLACK_SIGNING_SECRET: secret,
  PARTNER_SIMULATOR_PORT: port,
  PARTNER_SLACK_TEAM: team,
  PARTNER_SLACK_CHANNELS: channel + ",C33333333",
  PARTNER_SLACK_USERS: scripted ? user + ",U22222222" : user,
};
let thread = String(Date.now() / 1000);
if (scripted) {
  const root = join(work, "partner-workspace", team);
  for (const dir of ["creators", "policies"])
    mkdirSync(join(root, dir), { recursive: true });
  for (const id of ["river-demo", "sky-demo", "excluded-creator"]) {
    const profile = {
      id,
      name: id,
      rosters: ["trail"],
      profile: "https://www.youtube.com/@" + id,
    };
    writeFileSync(
      join(root, "creators", id + ".md"),
      "---\n" + JSON.stringify(profile) + "\n---\n",
    );
  }
  writeFileSync(
    join(root, "policies", "excluded-creator.json"),
    JSON.stringify({ excluded: ["example.com"], holds: [] }),
  );
}
const app = await fixtureApp(work);
let transportFailure = false;
const start = () => {
  const server = spawn(process.execPath, [...app.args, "--port", "3334"], {
    cwd: app.cwd,
    env,
    stdio: ["inherit", "inherit", "pipe"],
  });
  server.stderr.on("data", chunk => {
    process.stderr.write(chunk);
    if (chunk.includes("Queue delivery failed at the transport")) transportFailure = true;
  });
  return server;
};

let child = start();

async function send(text, author = user, valid = true, id = randomUUID(), recipient = channel) {
  const timestamp = String(Math.floor(Date.now() / 1000));
  const body = JSON.stringify({
    type: "event_callback",
    team_id: team,
    api_app_id: "A12345678",
    event_id: id,
    event_time: Number(timestamp),
    authorizations: [{ team_id: team, user_id: bot, is_bot: true }],
    event: {
      ...(recipient === dm
        ? { type: "message", channel_type: "im", text }
        : { type: "app_mention", text: "<@" + bot + "> " + text }),
      user: author,
      channel: recipient,
      team,
      ts: String(Date.now() / 1000),
      thread_ts: thread,
    },
  });
  const signature =
    "v0=" +
    createHmac("sha256", valid ? secret : "invalid")
      .update("v0:" + timestamp + ":" + body)
      .digest("hex");
  return fetch(root + "/eve/v1/slack", {
    method: "POST",
    body,
    headers: {
      "content-type": "application/json",
      "x-slack-request-timestamp": timestamp,
      "x-slack-signature": signature,
    },
  });
}
async function waitForReply(n, recipient = channel) {
  for (let i = 0; i < (scripted ? 60 : 180) && !failure && !posts[n]; i++)
    await delay(1000);
  if (failure) throw failure;
  assert.ok(posts[n], "Missing Slack reply " + n);
  assert.equal(posts[n].channel, recipient);
  assert.equal(posts[n].thread_ts, thread);
  console.log("Slack reply", n, posts[n].text?.slice(0, 200));
}
async function ready() {
  for (let i = 0; i < 40; i++) {
    if (child.exitCode !== null) throw new Error("Local server failed");
    if (
      await fetch(root + "/api/catalog").then(
        (r) => r.ok,
        () => false,
      )
    )
      break;
    await delay(500);
  }
}
try {
  await ready();
  assert.equal((await send("invalid", user, false)).ok, false);
  assert.ok((await send("denied", "U99999999")).ok);
  const event = randomUUID();
  assert.ok(
    (
      await send(
        "They reached out about a partnership. What should I say?",
        user,
        true,
        event,
      )
    ).ok,
  );
  await waitForReply(0);
  assert.match(posts[0].text, /message|brand|brief|paste|details|who|email/i);
  assert.ok(
    (
      await send(
        "They reached out about a partnership. What should I say?",
        user,
        true,
        event,
      )
    ).ok,
  );
  await delay(1500);
  assert.equal(posts.length, 1);
  assert.ok(
    (
      await send(
        "They want to boost our Reel. Just draft a one-sentence question about the usage period. Do not research.",
      )
    ).ok,
  );
  await waitForReply(1);
  assert.match(posts[1].text, /long|duration|period|usage|time/i);
  if (scripted) {
    const list = root + "/api/conversations?agent=brand-partner";
    const headers = { origin: root, "x-melon-workbench": "dashboard" };
    const catalog = await fetch(root + "/api/catalog/brand-partner/tools", { headers }).then(r => r.json());
    const search = catalog.tools.find(t => t.name === searchTool.name);
    // Eve appends the workflow return type when a tool declares outputSchema.
    const [description, signature] = searchTool.description.split("\n\nIn workflow programs, ");
    assert.equal(search.description, description);
    assert.match(signature, /^tools\.partner__youtube_search.*sources:/);
    assert.deepEqual(search.schema.required, searchTool.parameters.required);
    assert.deepEqual(search.schema.properties, searchTool.parameters.properties);
    const recent = () => fetch(list, { headers }).then(r => r.json());
    const rows = await recent();
    assert.deepEqual(await fetch(list).then(r => r.json()), []);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].subject, "They reached out about a partnership. What should I say?");
    const detail = root + "/api/conversations/" + rows[0].id;
    assert.equal((await fetch(detail)).status, 404);
    const snapshot = await fetch(detail, { headers }).then(r => r.json());
    assert.equal(snapshot.workspaceView, "shared");
    const files = root + "/api/workspaces/brand-partner?view=shared";
    const path = "brands/example.com.md";
    const note = await fetch(files + "&file=" + path, { headers }).then(r => r.json());
    assert.match(note.body, /buyer-followup-731/);
    const edit = await fetch(files, {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({ path, parent: note.revision, body: note.body + "\ndashboard-edit-935" }),
    });
    assert.equal(edit.status, 200);
    assert.ok(progress.updates.includes("◉ Brand research"), JSON.stringify(progress.updates));
    assert.doesNotMatch(progress.updates.join(" "), /fahrradtaschen|partner__|marker/i);
    assert.equal(snapshot.source, "Slack");
    assert.equal(snapshot.messages.filter(m => m.author === "participant").length, 2);
    assert.match(JSON.stringify(snapshot.messages), /boost our Reel/);
    assert.doesNotMatch(JSON.stringify(snapshot), /authorized-correction|<slack_message>|fixture-hunter|session_id/);
    assert.ok(snapshot.metrics.requests);
    const report = await fetch(detail + "?activity=1", { headers }).then(r => r.json());
    assert.ok(report.agents.some(a => a.tools.some(t => t.name === "web_answer" && t.result?.includes("linkless-answer-marker"))));
    assert.deepEqual(report.agents[0].assignments, []);
    assert.ok(report.agents.slice(1).some(agent => agent.assignments.length === 2), "Follow-up reused the same researcher");
    for (const agent of report.agents) assert.equal(agent.metrics.window, 256000);
    assert.ok(report.agents.slice(1).some(a => a.assignments.length && a.tools.length));
    const delegated = report.agents[0].tools.filter(t => t.name === "brand_research");
    assert.equal(delegated[0].request, "Research fahrradtaschen in DE");
    assert.equal(delegated[1].request, "Follow up on fahrradtaschen in DE");
    assert.equal(delegated[0].result, "first-study-marker");
    assert.doesNotMatch(JSON.stringify(report), /authorized-correction|<slack_message>|fixture-hunter|session_id|wrun_|Research assignment /);
    assert.equal((await fetch(detail + "?activity=1")).status, 404);
    assert.ok((await send("Check my assignment too", "U22222222")).ok);
    await waitForReply(2);
    assert.equal(children, 4);
    const afterSpeaker = await fetch(detail, { headers }).then(r => r.json());
    assert.equal(afterSpeaker.messages.filter(m => m.author === "participant").length, 3);
    assert.match(snapshot.externalUrl, /app\.slack\.com\/client\/T12345678\/C12345678/);
    assert.equal((await fetch(detail, { headers: {...headers, origin:"https://other.invalid"} })).status, 404);
    thread = String(Date.now() / 1000);
    await delay(50);
    assert.ok(
      (await send("Read the authorized note from another conversation")).ok,
    );
    await waitForReply(3);
    assert.match(posts[3].text, /Cold recovery succeeded/);
    assert.ok((await send("Compare our trail roster for the meeting.")).ok);
    await waitForReply(4);
    assert.match(posts[4].text, /Roster comparison complete/);
    assert.equal(children, 6);
    const study = (await recent()).find(row => row.id !== rows[0].id);
    assert.ok(study);
    const studyUrl = root + "/api/conversations/" + study.id + "?activity=1";
    assert.ok(
      (await send("Start a brand review and immediately cancel it.")).ok,
    );
    await waitForReply(5);
    assert.match(posts[5].text, /Study stopped/);
    assert.ok((await send("Continue that task now.")).ok);
    await waitForReply(6);
    assert.match(posts[6].text, /Resumed after cancellation/);
    const history = await fetch(studyUrl, { headers }).then(r => r.json());
    const studies = history.agents.filter(agent => agent.name === "brand_research");
    assert.ok(studies.length >= 2, "Cancelled and replacement sessions remain distinct");
    assert.ok(studies.every(agent => agent.status !== "unavailable"), "Closed research history remains inspectable");
    assert.ok((await send("Who handles creator partnerships in Germany?")).ok);
    await waitForReply(7);
    assert.match(posts[7].text, /Contact lookup complete/);
    thread = String(Date.now() / 1000);
    await delay(50);
    assert.ok((await send("Read the team's outreach note and record meeting-update-812. Keep private-dm-marker in this DM.", user, true, randomUUID(), dm)).ok);
    await waitForReply(8, dm);
    assert.match(posts[8].text, /Shared note available/);
    thread = String(Date.now() / 1000);
    await delay(50);
    assert.ok((await send("Who approached example.com before I pitch Max?", "U22222222", true, randomUUID(), "C33333333")).ok);
    await waitForReply(9, "C33333333");
    assert.match(posts[9].text, /Shared outreach confirmed/);
    assert.ok((await recent()).every(row => row.label !== "Slack DM"));

    // A restart preserves the bookmark and applies the new single-user grant.
    child.kill("SIGTERM");
    await once(child, "exit");
    env.PARTNER_SLACK_USERS = user;
    env.PARTNER_ROSTERS = "{}";
    child = start();
    await ready();
    const before = calls;
    const reopened = await fetch(detail, { headers }).then(r => r.json());
    assert.equal(reopened.workspaceView, "shared");
    assert.deepEqual(reopened.messages, afterSpeaker.messages);
    assert.equal(calls, before);
    thread = String(Date.now() / 1000);
    await delay(50);
    assert.ok((await send("Inspect this new DM", user, true, randomUUID(), dm)).ok);
    await waitForReply(10, dm);
    const direct = (await recent()).find(row => row.label === "Slack DM");
    assert.ok(direct);
    const result = await fetch(root + "/api/conversations/" + direct.id, { headers }).then(r => r.json());
    assert.equal(result.workspaceView, "shared");
    assert.equal(transportFailure, false, "local recovery should wait for the listener");
    assert.deepEqual(result.messages.map(m => m.text), ["Inspect this new DM", "DM inspection ready."]);
    for (const [i, message] of [
      "We signed Tess @tinyloaves. Add her to the team roster.",
      "Is Tess already on our roster? Avoid duplicates.",
      "Remove Tess from the roster but keep her research.",
    ].entries()) {
      thread = String(Date.now() / 1000);
      await delay(50);
      const recipient = i === 1 ? dm : channel;
      assert.ok((await send(message, user, true, randomUUID(), recipient)).ok);
      await waitForReply(11 + i, recipient);
    }
    const current = root + "/api/conversations/" + (await recent())[0].id;
    const changes = await fetch(current + "?events=1", { headers, signal: AbortSignal.timeout(20000) });
    assert.match(changes.headers.get("content-type"), /event-stream/);
    const reader = changes.body.getReader();
    const handshake = new TextDecoder().decode((await reader.read()).value);
    const streamSnapshot = await fetch(current, { headers }).then(r => r.json());
    assert.match(handshake, /^id: \d+\ndata: connected/);
    assert.equal(Number(handshake.split("\n")[0].slice(4)), streamSnapshot.position);
    assert.ok((await send("Research checkpoint-812.")).ok);
    assert.match(new TextDecoder().decode((await reader.read()).value), /data: changed/);
    await reader.cancel();
    const waitControl = async action => {
      for (let n = 0; n < 40; n++) {
        const {control} = await fetch(current, {headers}).then(r => r.json());
        if (control?.action === action)
          return current + "?" + new URLSearchParams({action, turn:control.turnId});
        await delay(100);
      }
      assert.fail("Missing control " + action);
    };
    const stop = await waitControl("stop");
    const post = {method:"POST", headers};
    assert.equal((await fetch(stop, {method:"POST"})).status, 404);
    assert.equal((await fetch(stop, post)).status, 202);
    const resume = await waitControl("resume");
    assert.equal((await fetch(stop, post)).status, 409);
    assert.equal((await fetch(resume, post)).status, 202);
    await waitForReply(14);
    assert.match(posts[14].text, /Resumed from checkpoint/);
    const settled = await fetch(studyUrl, { headers }).then(r => r.json());
    const closed = settled.agents.filter(agent => agent.name === "brand_research");
    console.log("Study history", closed.map(a => [a.name,a.status,a.assignments.length]));
    assert.equal(closed.length, studies.length);
    assert.ok(closed.every(agent => agent.assignments.length > 0), "Read history after the child has shut down");
  }
  console.log("Verified signature, access, duplicate and follow-up");
} finally {
  child.kill("SIGTERM");
  server.close();
  if (child.exitCode === null)
    await Promise.race([once(child, "exit"), delay(5000)]);
  if (child.exitCode === null && !child.signalCode) child.kill("SIGKILL");
  rmSync(work, { force: true, recursive: true, maxRetries: 5 });
}
