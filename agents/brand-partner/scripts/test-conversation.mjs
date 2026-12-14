import { modelReply } from "../../../scripts/fixture-response.mjs";
import { fixtureApp } from "../../../apps/backend/scripts/fixture-app.mjs";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const work = mkdtempSync(join(tmpdir(), "melon-conversation-"));
const app = await fixtureApp(work);
let phase = 0,
  calls = 0;
const model = createServer(async (req, res) => {
  let raw = "";
  for await (const chunk of req) raw += chunk;
  const input = JSON.parse(raw);
  const text = JSON.stringify(input.messages);
  console.log(
    "Fixture phase",
    phase,
    ++calls,
    text.includes("first-note"),
    text.includes("saved-value"),
  );
  if (phase === 5 && calls === 7) await delay(800);
  if (calls > 12) return res.writeHead(400).end();
  if (phase === 1 && calls === 1)
    return modelReply(input, res, [
      "bash",
      { command: "mkdir -p documents && echo saved-value > documents/test.md" },
    ]);
  if (phase === 2 && calls === 3)
    return modelReply(input, res, [
      "read_file",
      { filePath: "documents/test.md" },
    ]);
  const answer =
    phase === 1
      ? "First reply"
      : phase === 4
        ? text.includes("first-note")
          ? "Leak"
          : "Clean"
        : text.includes("first-note") && text.includes("saved-value")
          ? "Continued"
          : "Missing history";
  modelReply(input, res, ["eve__reply", { answer }]);
});
model.listen(0, "127.0.0.1");
await once(model, "listening");
const probe = createServer();
probe.listen(0, "127.0.0.1");
await once(probe, "listening");
const port = String(probe.address().port);
probe.close();
await once(probe, "close");
const root = "http://127.0.0.1:" + port;
let child;
async function start() {
  child = spawn(process.execPath, [...app.args, "--port", port], {
    cwd: work,
    stdio: "inherit",
    env: {
      ...process.env,
      MELON_CRAWL_URL: "https://crawler.example",
      HUNTER_API_KEY: "fixture-hunter",
      CHEAP_VERIFIER_API_KEY: "fixture-verifier",
      MELON_WORLD: "local",
      MELON_WORKBENCH: "local",
      WORKFLOW_POSTGRES_URL: "",
      PORT: port,
      WORKFLOW_LOCAL_BASE_URL: root,
      WORKFLOW_LOCAL_DATA_DIR: work,
      OPENAI_COMPATIBLE_BASE_URL:
        "http://127.0.0.1:" + model.address().port + "/v1",
      OPENAI_COMPATIBLE_MODEL: "fixture",
      OPENAI_COMPATIBLE_API_KEY: "fixture",
      SLACK_BOT_TOKEN: "",
      SLACK_APP_TOKEN: "",
      SLACK_SIGNING_SECRET: "",
    },
  });
  for (let n = 0; n < 150; n++) {
    if (child.exitCode !== null) throw Error("Server failed");
    if ((await fetch(root + "/api/runs").catch(() => null))?.ok) return;
    await delay(200);
  }
  throw Error("Timed out");
}
async function stop() {
  if (!child || child.exitCode !== null) return;
  const exit = once(child, "exit");
  child.kill("SIGTERM");
  await exit;
}
async function turn(question, after) {
  phase++;
  const id = randomUUID();
  const post = () =>
    fetch(root + "/api/runs", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        id,
        agent: "brand-partner",
        input: { question },
        after,
      }),
    });
  const response = await post();
  assert.equal(response.status, 202, await response.text());
  for (let n = 0; n < 200; n++) {
    const run = await (await fetch(root + "/api/runs/" + id)).json();
    if (run.status === "completed") {
      assert.equal((await post()).status, 202);
      assert.ok(run.turnId);
      assert.equal(
        run.result.answer,
        phase === 1 ? "First reply" : phase === 4 ? "Clean" : "Continued",
      );
      return run;
    }
    assert.ok(["running", "queued"].includes(run.status), JSON.stringify(run));
    await delay(300);
  }
  throw Error("Timed out waiting for run");
}
try {
  await start();
  const catalog = await (await fetch(root + "/api/catalog")).json();
  const partner = catalog.find(agent => agent.id === "brand-partner");
  const roles = partner.roles.map(role => role.id);
  const capabilities = partner.capabilities.map(tool => tool.name);
  assert.equal(roles.length, 4);
  for (const role of ["brand", "creator", "contact"]) assert.ok(roles.includes(role));
  for (const name of ["partner__research_partnership", "partner__discover_identity", "partner__web_answer"])
    assert.ok(capabilities.includes(name), name);
  for (const name of ["partner__crawl", "partner__crawl_read", "partner__crawl_interact"])
    assert.deepEqual(partner.capabilities.find(t => t.name === name)?.roleIds?.toSorted(), ["brand", "contact", "creator"]);
  const enrichment = partner.capabilities.find(t => t.name === "partner__contact_enrichment");
  assert.deepEqual(enrichment?.roleIds, ["contact"]);
  assert.deepEqual(partner.capabilities.find(t => t.name === "partner__verify_email")?.roleIds, ["contact"]);
  assert.doesNotMatch(JSON.stringify(catalog), /fixture-hunter|fixture-verifier/);
  const audit = catalog.find(agent => agent.id === "ad-destination-audit");
  assert.ok(!audit.roles.some(role => role.id.startsWith("partner__")));
  const a = await turn("first-note");
  await stop();
  await start();
  const b = await turn("Read my file", a.id);
  const c = await turn("What did we learn?", b.id);
  assert.equal(c.conversationId, a.id);
  const rows = await (
    await fetch(root + "/api/runs?conversation=" + a.id)
  ).json();
  assert.equal(new Set(rows.map((r) => r.turnId)).size, 3);
  const d = await turn("Separate conversation");
  assert.notEqual(d.conversationId, a.id);
  assert.equal(calls, 6);
  phase = 5;
  const queued = [randomUUID(), randomUUID()];
  for (const [index, id] of queued.entries()) {
    const response = await fetch(root + "/api/runs", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        id,
        agent: "brand-partner",
        after: index ? queued[0] : c.id,
        input: { question: "Queue " + index },
      }),
    });
    assert.equal(response.status, 202);
  }
  for (let n = 0; n < 150; n++) {
    const run = await (await fetch(root + "/api/runs/" + queued[1])).json();
    if (run.status === "completed") break;
    assert.ok(["queued", "running"].includes(run.status), run.error);
    await delay(300);
  }
  const history = await (
    await fetch(root + "/api/conversations/" + a.id)
  ).json();
  assert.equal(history.length, 5);
  assert.ok(
    history.every(
      (row) => row.status === "completed" && row.conversationId === a.id,
    ),
  );
  assert.equal(new Set(history.map((r) => r.turnId)).size, 5);
  assert.equal(calls, 8);
  assert.doesNotMatch(
    JSON.stringify(history),
    /partnerRun|session_id|systemInstructions|deliveryId/,
  );
  console.log("Verified queued messages and report-only projection.");
  console.log(
    "Verified three turns, restart, duplicate submission and isolated chat.",
  );
} finally {
  await stop();
  model.close();
  rmSync(work, { recursive: true, force: true });
}
