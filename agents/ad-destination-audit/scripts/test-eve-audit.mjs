import { fixtureApp } from "../../../apps/backend/scripts/fixture-app.mjs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createServer } from "node:http";
import { once } from "node:events";
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

// Exercise real Eve sessions and the workflow compiler with a scripted model.
let lead = 0,
  child = 0,
  targets = [],
  receipt,
  delegated = false;
let hold;
let hosted = true;
const server = createServer(async (req, res) => {
  let body = "";
  for await (const c of req) body += c;
  const { messages, tools, stream } = JSON.parse(body);
  const names = tools.map((t) => t.function.name);
  const instructions = messages.filter(m => ["system", "developer"].includes(m.role));
  assert.equal(JSON.stringify(instructions).includes("/workspace/documents"), hosted);
  const root = names.includes(hosted ? "audit__discover_ads" : "discover_ads");
  const prefix = hosted && root ? "audit__" : "";
  // Both hosted roles can manage tasks. No audit tools are deferred.
  assert.deepEqual(
    names.sort(),
    [
      ...(hosted ? ["eve__task_cancel", "eve__task_wait"] : []),
      ...(hosted
        ? [
            "read_file",
            "write_file",
            "edit_file",
            "glob",
            "grep",
            "bash",
          ].map(name => root ? name : "audit__" + name).concat(root ? [] : ["workflow"])
        : []),
      ...(root ? [prefix + "discover_ads", prefix + "delegate"] : []),
      prefix + "inspect_pages",
      prefix + "get_evidence",
      prefix + "submit_findings",
      prefix + "submit_assessment",
    ].sort(),
  );
  if (hold && !root) {
    hold.started.resolve();
    await hold.release.promise;
  }
  const step = root ? ++lead : ++child;
  const last = messages.at(-1).content;
  console.log(
    root ? "lead" : "investigator",
    step,
    names.join(","),
    JSON.stringify(last).slice(0, 115),
  );
  let name,
    args = {};
  if (root && step === 1) name = "discover_ads";
  if (root && step === 2) {
    targets = JSON.parse(last).targets.map((t) => t.target);
    name = "delegate";
    args = { objective: "Verify the three synthetic offers", targets };
  }
  if (!root && step === 1) {
    name = "inspect_pages";
    args = { targets };
  }
  if (!root && step === 2) {
    receipt = JSON.parse(last).find((row) => !row.saved);
    name = "submit_findings";
    args = {
      findings: [
        {
          target: receipt.target,
          issue: null,
          comparisons: [
            {
              references: [0],
              status: "healthy",
              observedOffer: null,
              advertisedOffer: null,
              evidence: "Trail bag is available",
              observations: [receipt.landingObservationId],
            },
          ],
        },
      ],
    };
  }
  if (root && step === 3) delegated = JSON.parse(last).counts?.healthy === 1;
  if (step === 3) {
    name = "submit_assessment";
    args = { summary: "Checked synthetic pages" };
  }
  const id = randomUUID();
  const message = {
    role: "assistant",
    ...(name
      ? {
          tool_calls: [
            {
              index: 0,
              id: "call_" + id,
              type: "function",
              function: { name: prefix + name, arguments: JSON.stringify(args) },
            },
          ],
        }
      : { content: "Checked synthetic pages" }),
  };
  const result = {
    id,
    model: "fixture",
    created: 1,
    choices: [
      {
        index: 0,
        [stream ? "delta" : "message"]: message,
        finish_reason: name ? "tool_calls" : "stop",
      },
    ],
    usage: { prompt_tokens: 2, completion_tokens: 2, total_tokens: 4 },
  };
  res.setHeader(
    "Content-Type",
    stream ? "text/event-stream" : "application/json",
  );
  res.end(
    stream
      ? "data: " + JSON.stringify(result) + "\n\ndata: [DONE]\n\n"
      : JSON.stringify(result),
  );
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const env = {
  ...process.env,
  OPENAI_COMPATIBLE_BASE_URL:
    "http://127.0.0.1:" + server.address().port + "/v1",
  OPENAI_COMPATIBLE_API_KEY: "fixture",
  OPENAI_COMPATIBLE_MODEL: "fixture",
};
// A successful model turn can still hide a failed background sandbox startup.
function checkSandbox(child) {
  let diagnostics = "";
  child.stderr.setEncoding("utf8").on("data", (chunk) => {
    diagnostics += chunk;
    process.stderr.write(chunk);
  });
  return () =>
    assert.doesNotMatch(
      diagnostics,
      /background sandbox preparation failed|SandboxTemplateNotProvisionedError/,
    );
}

async function standalone() {
  lead = child = 0;
  delegated = false;
  const cli = spawn(
    process.execPath,
    [
      "agents/ad-destination-audit/dist/standalone/bin/ad-destination-audit.js",
      "--example",
    ],
    { env, stdio: ["ignore", "pipe", "pipe"], timeout: 90000 },
  );
  const verify = checkSandbox(cli);
  let output = "";
  cli.stdout.on("data", (chunk) => (output += chunk));
  try {
    const [code] = await once(cli, "exit");
    assert.equal(code, 0);
    verify();
    assert.ok(delegated);
    assert.equal(
      JSON.parse(output).advertisers.flatMap((a) => a.findings).length,
      3,
    );
  } finally {
    if (cli.exitCode === null) cli.kill();
  }
}

async function dashboard() {
  lead = child = 0;
  delegated = false;
  const temp = await mkdtemp(join(tmpdir(), "eve-test-"));
  const probe = createServer();
  probe.listen(0, "127.0.0.1");
  await once(probe, "listening");
  const port = String(probe.address().port);
  probe.close();
  await once(probe, "close");
  const origin = "http://127.0.0.1:" + port;
  const app = await fixtureApp(temp);
  const backend = spawn(process.execPath, [...app.args, "--port", port], {
    cwd: app.cwd,
    env: {
      ...env,
      PORT: port,
      WORKFLOW_LOCAL_BASE_URL: origin,
      WORKFLOW_LOCAL_DATA_DIR: temp,
      PARTNER_SLACK_APP_TOKEN: "",
      TRACKER_SLACK_APP_TOKEN: "",
      TRACKER_SLACK_BOT_TOKEN: "",
      WORKFLOW_POSTGRES_URL: "",
      MELON_WORLD: "local",
    },
    stdio: ["ignore", "inherit", "pipe"],
  });
  const verify = checkSandbox(backend);
  const exit = once(backend, "exit");
  try {
    const get = async (path) => (await fetch(origin + "/api/" + path)).json();
    for (let n = 0; n < 100; n++) {
      try {
        await get("catalog");
        break;
      } catch {
        await delay(200);
      }
    }
    async function launch() {
      const id = randomUUID();
      const start = await fetch(origin + "/api/runs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          id,
          agent: "ad-destination-audit",
          input: { domains: ["example.invalid"] },
        }),
      });
      assert.equal(start.status, 202);
      return id;
    }
    const audit = (await get("catalog")).find(agent => agent.id === "ad-destination-audit");
    assert.deepEqual(audit.roles.map(role => role.id), ["lead", "delegate"]);
    const byName = new Map(audit.capabilities.map(tool => [tool.name, tool.roleIds]));
    assert.deepEqual(byName.get("audit__delegate"), ["lead"]);
    assert.ok(!byName.has("audit__investigator"), "The investigator runs only through the delegate workflow");
    assert.deepEqual(byName.get("audit__inspect_pages"), ["lead"]);
    assert.deepEqual(byName.get("inspect_pages"), ["delegate"]);
    assert.ok(!byName.has("audit__bash"));
    assert.deepEqual(byName.get("bash"), ["lead", "delegate"]);
    assert.equal(audit.capabilities.find(t => t.name === "bash").byRole.delegate.name, "audit__bash");
    assert.ok(!audit.capabilities.some(tool => tool.name.startsWith("partner__")));
    const id = await launch();
    let status;
    for (let n = 0; n < 120; n++) {
      status = (await get("runs/" + id)).status;
      if (!["running", "queued"].includes(status)) break;
      await delay(500);
    }
    assert.equal(status, "completed");
    assert.ok(delegated);
    const events = await get("runs/" + id + "/activity");
    const usage = events.filter((e) => e.data?.kind === "model-usage");
    console.log("Usage events", usage.length);
    assert.equal(usage.length, lead + child);
    assert.equal(usage.reduce((sum, event) => sum + event.data.tokens, 0), 4 * (lead + child));
    // Pause the investigator while cancelling the lead. A late model response
    // must not start inspection or change the cancelled run.
    lead = child = 0;
    hold = {
      started: Promise.withResolvers(),
      release: Promise.withResolvers(),
    };
    const cancelled = await launch();
    try {
      await Promise.race([
        hold.started.promise,
        delay(20000, undefined, { ref: false }).then(() =>
          assert.fail("No child turn"),
        ),
      ]);
      const cancel = await fetch(
        origin + "/api/runs/" + cancelled + "/cancel",
        { method: "POST" },
      );
      assert.equal((await cancel.json()).status, "cancelled");
      await delay(1500);
    } finally {
      hold.release.resolve();
      hold = undefined;
    }
    await delay(1500);
    assert.equal((await get("runs/" + cancelled)).status, "cancelled");
    assert.ok(
      !(await get("runs/" + cancelled + "/activity")).some(
        (e) => e.data?.tool === "inspect_pages",
      ),
    );
    console.log("Cancelled an active investigator");
    verify();
  } finally {
    backend.kill();
    // An interrupted workflow can leave a queue retry timer in the test server.
    const cleanup = setTimeout(() => backend.kill("SIGKILL"), 6000);
    await exit;
    clearTimeout(cleanup);
    await rm(temp, { recursive: true, force: true, maxRetries: 5 });
  }
}
try {
  await dashboard();
  hosted = false;
  await standalone();
} finally {
  server.close();
}
