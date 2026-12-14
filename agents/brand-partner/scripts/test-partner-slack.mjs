import { modelReply } from "../../../scripts/fixture-response.mjs";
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
const scripted = process.argv.includes("--scripted");
let task,
  failure,
  calls = 0,
  children = 0;
const started = new Set();
const markers = [
  "first-study-marker",
  "continued-study-marker",
  "new-speaker-marker",
];
let wrote = false;
function respond({ messages, tools }) {
  assert.ok(++calls < 40);
  const names = tools.map((t) => t.function.name);
  const text = JSON.stringify(messages);
  const last = String(messages.at(-1).content);
  const phase = posts.length;
  const root = names.includes("partner__research_partnership");
  console.log(
    phase,
    root ? "Coordinator" : "Specialist",
    names.join(),
    last.slice(0, 120),
  );
  assert.doesNotMatch(text, /excluded-message/);
  assert.ok(names.includes(root ? "bash" : "partner__bash") && names.includes("workflow"));
  assert.ok(
    !names.includes("partner__private_context") && !names.includes("partner__save_creator"),
  );
  for (const tool of ["partner__crawl", "partner__crawl_read", "partner__crawl_interact"])
    assert.equal(names.includes(tool), !root, tool);
  assert.equal(names.includes("partner__verify_email"), phase === 7 && !root);
  assert.equal(names.includes("partner__contact_enrichment"), phase === 7 && !root);
  if (phase === 7 && root) {
    if (!started.has(phase)) {
      started.add(phase);
      return ["partner__research_partnership", {
        direction: "Outbound", brand: "example.com", market: "DE",
        roles: ["contact"], focus: "Who manages creator partnerships?",
      }];
    }
    if (!text.includes("contact-marker")) return ["eve__task_wait", {}];
    return "Contact lookup complete.";
  }
  if (phase >= 5 && root) {
    const taskId = text.match(/partner__research_partnership-[a-z0-9]+/i)?.[0];
    assert.ok(taskId);
    if (!started.has(phase)) {
      started.add(phase);
      return [
        "partner__research_partnership",
        {
          taskId,
          direction: "Inbound",
          brand: "example.com",
          roles: ["brand"],
          market: "US",
          sources: ["web"],
          focus: "Campaign timeline",
        },
      ];
    }
    if (phase === 5) {
      if (!started.has("cancel")) {
        assert.ok(
          last.includes('id="' + taskId + '"') &&
            last.includes('status="working"'),
        );
        started.add("cancel");
        return ["eve__task_cancel", { taskId }];
      }
      assert.ok(
        last.includes("<idle>") && last.includes('id="' + taskId + '"'),
      );
      assert.equal(children, 5);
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
      if (!started.has(phase)) {
        started.add(phase);
        return [
          "partner__research_partnership",
          {
            direction: "Roster",
            creator: "trail",
            brand: "example.com",
            market: "US",
            roles: ["creator"],
            sources: ["web"],
            focus: "Compare trail demos",
          },
        ];
      }
      if (!text.includes("roster-marker")) {
        assert.doesNotMatch(last, /error|failed/i);
        return ["eve__task_wait", {}];
      }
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
    if (!wrote) {
      wrote = true;
      return ["partner__bash", { command: "echo public-note-731 > documents/slack.md" }];
    }
    ++children;
    if (phase === 1) assert.match(text, /first-study-marker/);
    if (phase === 2)
      assert.doesNotMatch(text, /first-study-marker|continued-study-marker/);
    const params = tools.find((t) => t.function.name === "eve__reply").function
      .parameters;
    console.log("Reply keys", Object.keys(params.properties));
    const reply = {
      findings: [],
      concerns: [
        phase === 4
          ? "roster-marker"
          : phase === 6
            ? "after-cancel-marker"
            : phase === 7 ? "contact-marker" : markers[phase],
      ],
    };
    return [
      "eve__reply",
      params.properties.findings
        ? reply
        : { [Object.keys(params.properties)[0]]: reply },
    ];
  }
  if (phase === 3) {
    assert.doesNotMatch(text, /first-study-marker|continued-study-marker/);
    assert.match(text, /Earlier Slack replies could not be loaded/);
    if (!started.has(phase)) {
      started.add(phase);
      return ["read_file", { filePath: "documents/slack.md" }];
    }
    assert.match(last, /public-note-731/);
    return "Cold recovery succeeded.";
  }
  assert.match(text, /authorized-correction/);
  if (!started.has(phase)) {
    started.add(phase);
    if (phase) assert.ok(task);
    return [
      "partner__research_partnership",
      {
        direction: "Inbound",
        brand: "example.com",
        roles: ["brand"],
        market: "US",
        sources: ["web"],
        focus: phase ? "Follow up" : "Review",
        ...(phase ? { taskId: task } : {}),
      },
    ];
  }
  task ??= text.match(/partner__research_partnership-[a-z0-9]+/i)?.[0];
  if (!text.includes(markers[phase])) {
    assert.doesNotMatch(last, /error|failed/i);
    return ["eve__task_wait", {}];
  }
  return phase === 2
    ? "Second speaker checked."
    : phase
      ? "What is the usage period?"
      : "Please paste the brief.";
}
const team = "T12345678",
  channel = "C12345678",
  user = "U12345678",
  bot = "UBOT12345";
const server = createServer(async (req, res) => {
  let body = "";
  for await (const chunk of req) body += chunk;
  const args = body.startsWith("{")
    ? JSON.parse(body)
    : Object.fromEntries(new URLSearchParams(body));
  if (scripted && req.url.startsWith("/v1/")) {
    try {
      if (
        posts.length === 5 &&
        args.tools.some((t) => t.function.name === "eve__reply")
      ) {
        await delay(4000);
        if (res.destroyed) return;
      }
      return modelReply(args, res, respond(args));
    } catch (error) {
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
  if (
    method === "chat.postMessage" &&
    (!scripted ||
      /paste the brief|usage period|Second speaker checked|Cold recovery succeeded|Roster comparison complete|Study stopped|Resumed after cancellation|Contact lookup complete/.test(
        JSON.stringify(args),
      ))
  ) {
    posts.push({
      ...args,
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
      channel,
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
  WORKFLOW_POSTGRES_URL: "",
  ...(scripted
    ? {
        OPENAI_COMPATIBLE_BASE_URL: "http://127.0.0.1:" + port + "/v1",
        OPENAI_COMPATIBLE_MODEL: "fixture",
        OPENAI_COMPATIBLE_API_KEY: "fixture",
        MELON_CRAWL_URL: "https://crawler.example",
        HUNTER_API_KEY: "fixture-hunter",
        CHEAP_VERIFIER_API_KEY: "fixture-verifier",
      }
    : {}),
  PORT: "3334",
  WORKFLOW_LOCAL_BASE_URL: root,
  WORKFLOW_LOCAL_DATA_DIR: work,
  SLACK_APP_TOKEN: "",
  PARTNER_ROSTERS: scripted ? JSON.stringify({ [channel]: ["trail"] }) : "{}",
  PARTNER_SLACK_EDITORS: "",
  SLACK_BOT_TOKEN: "xoxb-local-simulation",
  SLACK_SIGNING_SECRET: secret,
  PARTNER_SIMULATOR_PORT: port,
  PARTNER_SLACK_TEAM: team,
  PARTNER_SLACK_CHANNELS: channel,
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
const child = spawn(process.execPath, [...app.args, "--port", "3334"], {
  cwd: app.cwd,
  env,
  stdio: "inherit",
});

async function send(text, author = user, valid = true, id = randomUUID()) {
  const timestamp = String(Math.floor(Date.now() / 1000));
  const body = JSON.stringify({
    type: "event_callback",
    team_id: team,
    api_app_id: "A12345678",
    event_id: id,
    event_time: Number(timestamp),
    authorizations: [{ team_id: team, user_id: bot, is_bot: true }],
    event: {
      type: "app_mention",
      text: "<@" + bot + "> " + text,
      user: author,
      channel,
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
async function waitForReply(n) {
  for (let i = 0; i < (scripted ? 60 : 180) && !failure && !posts[n]; i++)
    await delay(1000);
  if (failure) throw failure;
  assert.ok(posts[n], "Missing Slack reply " + n);
  assert.equal(posts[n].channel, channel);
  assert.equal(posts[n].thread_ts, thread);
  console.log("Slack reply", n, posts[n].text?.slice(0, 200));
}
try {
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
    assert.ok((await send("Check my assignment too", "U22222222")).ok);
    await waitForReply(2);
    assert.equal(children, 3);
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
    assert.equal(children, 5);
    assert.ok(
      (await send("Start a brand review and immediately cancel it.")).ok,
    );
    await waitForReply(5);
    assert.match(posts[5].text, /Study stopped/);
    assert.ok((await send("Continue that task now.")).ok);
    await waitForReply(6);
    assert.match(posts[6].text, /Resumed after cancellation/);
    assert.ok((await send("Who handles creator partnerships in Germany?")).ok);
    await waitForReply(7);
    assert.match(posts[7].text, /Contact lookup complete/);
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
