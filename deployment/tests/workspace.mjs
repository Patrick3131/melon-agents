import { modelReply } from "./fixtures/model-response.mjs";
import { runSession } from "@melon/agent-runtime/eve-delivery";
import { z } from "zod";
import { Client } from "eve/client";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { createServer } from "node:http";
import { spawn, execFileSync } from "node:child_process";
import {
  mkdir,
  mkdtemp,
  copyFile,
  symlink,
  writeFile,
  rm,
} from "node:fs/promises";
import { join, resolve, dirname } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

// A real, independent Eve app. Only the OpenAI-compatible endpoint is scripted.
const cwd = await mkdtemp(join(tmpdir(), "eve-comparison-"));
const eve = fileURLToPath(
  new URL("./bin/eve.js", import.meta.resolve("eve/package.json")),
);
const docs = "documents/notes/comparison.md";
let phase = "write",
  task,
  error,
  count = 0;
const seen = new Set();
function respond({ messages, tools }) {
  assert.ok(++count < 30, "Unexpected model loop");
  if (phase === "compact")
    return "Saved comparison at documents/notes/comparison.md. Read the file for updated evidence.";
  if (phase === "retry") return ["eve__reply", { answer: "Only once" }];
  const names = tools.map((t) => t.function.name);
  const last = String(messages.at(-1).content);
  const text = JSON.stringify(messages);
  const child = !names.includes("compare");
  console.log(
    phase,
    child ? "child" : "parent",
    names.join(),
    last.slice(0, 95),
  );
  if (phase === "new" || phase === "other") {
    if (phase === "new" && !seen.has("grep")) {
      seen.add("grep");
      return ["bash", { command: "cd documents && grep -rE 'Hum[a-z]+ edit' ." }];
    }
    if (phase === "new" && !seen.has(phase)) assert.match(last, /Human edit/);
    if (!seen.has(phase)) {
      seen.add(phase);
      return ["read_file", { filePath: docs }];
    }
    if (phase === "new") assert.match(text, /Human edit/);
    else {
      assert.match(last, /File not found/);
      assert.doesNotMatch(text, /Human edit|Initial comparison/);
    }
    return "Checked";
  }
  if (child) {
    if (phase === "write") {
      if (!seen.has("write")) {
        seen.add("write");
        return [
          "bash",
          {
            command:
              "mkdir -p documents/notes && echo 'Initial comparison' > " + docs,
          },
        ];
      }
      return "Recorded first comparison";
    }
    assert.match(text, /Recorded first comparison/);
    if (!seen.has("read")) {
      seen.add("read");
      return [
        "workflow",
        { js: 'return await tools.read_file({filePath:"' + docs + '"})' },
      ];
    }
    assert.match(text, /Human edit/);
    return "Found human revision";
  }
  if (!seen.has("assign" + phase)) {
    seen.add("assign" + phase);
    return [
      "compare",
      {
        message:
          phase === "write"
            ? "Compare these documents"
            : "Read the latest copy",
        ...(task ? { taskId: task } : {}),
      },
    ];
  }
  task ??= text.match(/compare-[a-z0-9]+/i)?.[0];
  if (
    names.includes("eve__task_wait") &&
    !text.includes(
      phase === "write" ? "Recorded first comparison" : "Found human revision",
    )
  )
    return ["eve__task_wait", {}];
  assert.ok(task);
  assert.match(
    text,
    phase === "write" ? /Recorded first comparison/ : /Found human revision/,
  );
  return "Ready";
}
const model = createServer(async (req, res) => {
  let body = "";
  for await (const chunk of req) body += chunk;
  let response;
  const input = JSON.parse(body);
  try {
    response = respond(input);
  } catch (e) {
    error ??= e;
    response = "Failed";
  }
  modelReply(input, res, response);
});
async function put(name, text) {
  const path = join(cwd, name);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, text);
}
let server;
try {
  await symlink(resolve("node_modules"), join(cwd, "node_modules"), "dir");
  await mkdir(join(cwd, "src/workspace"), { recursive: true });
  for (const f of [
    "workspace/session",
    "workspace/knowledge",
    "workspace/lessons",
    "workspace/tools",
    "store",
    "config",
    "workspace/documents",
  ])
    await copyFile(
      "apps/backend/src/" + f + ".ts",
      join(cwd, "src", f + ".ts"),
    );
  await copyFile("apps/backend/package.json", join(cwd, "package.json"));
  await put(
    "agent/channels/eve.ts",
    `import {eveChannel} from "eve/channels/eve";
 export default eveChannel({auth:req=>{
  const id=req.headers.get("authorization")==="Bearer first"?"comparison":"other";
  return {authenticator:"fixture",principalType:"user",principalId:id,attributes:{}};
 }});`,
  );
  await put(
    "src/access.ts",
    `import {existsSync} from "node:fs";
    export async function grant(session){
      const audience = existsSync("cutover") ? "new-team" : "team";
      return {agent:session.auth.current.principalId,audience,author:"fixture",writable:true,sessionId:session.id};
    }`,
  );
  for (const child of [false, true]) {
    const base = child ? "agent/subagents/compare/" : "agent/",
      src = child ? "../../../../src/" : "../../src/";
    await put(
      base + "instructions.md",
      "Compare documents. Save useful research under documents/.",
    );
    await put(
      base + "agent.ts",
      `import {defineAgent} from "eve";import {createOpenAICompatible} from "@ai-sdk/openai-compatible";
    import {defineDynamic} from "eve/models";
    const model=defineDynamic(()=>({model:createOpenAICompatible({apiKey:"fixture",name:"fixture",baseURL:process.env.FIXTURE_URL}).chatModel("fixture"),modelContextWindowTokens:64000}));
    export default defineAgent({model,defaultTools:false,description:"Compare two documents"});`,
    );
    await put(
      base + "tools/files.ts",
      `import {defineDynamic} from "eve/tools";import {fileResolver} from "${src}workspace/tools";import {grant} from "${src}access";export default defineDynamic(fileResolver(grant));`,
    );
    await put(
      base + "hooks/files.ts",
      `import {workspaceHooks} from "${src}workspace/session";import {grant} from "${src}access";export default workspaceHooks(grant);`,
    );
    await put(
      base + "tools/workflow.ts",
      `import {workflow} from "eve/tools/workflow";export default workflow({mode:"execute",tools:true});`,
    );
    if (child)
      await put(
        base + "sandbox.ts",
        'import {defineParentSandbox} from "eve/sandbox";export default defineParentSandbox();',
      );
    else
      await copyFile(
        "apps/backend/agent/sandbox.ts",
        join(cwd, base + "sandbox.ts"),
      );
  }
  model.listen(0, "127.0.0.1");
  await once(model, "listening");
  const probe = createServer();
  probe.listen(0, "127.0.0.1");
  await once(probe, "listening");
  const port = String(probe.address().port);
  probe.close();
  await once(probe, "close");
  const baseUrl = "http://127.0.0.1:" + port;
  const env = {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    PORT: port,
    WORKFLOW_LOCAL_DATA_DIR: cwd,
    WORKFLOW_LOCAL_BASE_URL: baseUrl,
    FIXTURE_URL: "http://127.0.0.1:" + model.address().port + "/v1",
  };
  execFileSync(process.execPath, [eve, "build"], {
    cwd,
    env,
    stdio: "inherit",
    timeout: 90000,
  });
  server = spawn(
    process.execPath,
    [eve, "start", "--host", "127.0.0.1", "--port", port],
    { cwd, env, stdio: "inherit" },
  );
  for (let i = 0; i < 80; i++) {
    try {
      await fetch(baseUrl);
      break;
    } catch {
      await delay(120);
    }
  }
  const create = async (bearer = "first") =>
    (await new Client({ baseUrl, auth: { bearer } }).sessions.create()).session;
  async function ask(session) {
    const res = await (
      await session.send("Please " + phase)
    ).result({ signal: AbortSignal.timeout(30000) });
    if (error) throw error;
    assert.equal(res.status, "completed", JSON.stringify(res));
  }
  phase = "retry";
  const keyed = runSession(baseUrl, "first");
  const state = await keyed.create("fixture-creation");
  assert.equal(
    (await keyed.create("fixture-creation")).sessionId,
    state.sessionId,
  );
  const onceCount = count;
  for (let i = 0; i < 2; i++) {
    const answer = await keyed.send(
      keyed.attach(state),
      "one-turn",
      "Only once",
      z.object({ answer: z.string() }),
      AbortSignal.timeout(20000),
    );
    assert.deepEqual(answer.result, { answer: "Only once" });
    assert.ok(answer.turnId);
  }
  assert.equal(count, onceCount + 1);
  phase = "write";
  const session = await create();
  await ask(session);
  process.env.MELON_WORLD = "local";
  process.env.WORKFLOW_LOCAL_DATA_DIR = cwd;
  const { documents } = await import("../../apps/backend/src/workspace/documents.ts");
  const store = documents(async () => ({
    agent: "comparison",
    audience: "team",
    author: "human",
    writable: true,
  }));
  const file = await store.read("notes/comparison.md");
  assert.match(file.body, /Initial comparison/);
  await store.save({
    path: file.path,
    parent: file.revision,
    body: "Human edit",
  });
  phase = "follow";
  await ask(session);
  const { events } = await session.snapshot();
  const childIds = events
    .filter((e) => e.type === "child.sent")
    .map((e) => e.data.sessionId);
  assert.equal(childIds.length, 2);
  assert.equal(new Set(childIds).size, 1);
  phase = "compact";
  const compacted = await (
    await session.compact()
  ).result({ signal: AbortSignal.timeout(30000) });
  assert.equal(compacted.status, "completed", JSON.stringify(compacted));
  phase = "new";
  await ask(session);
  seen.delete("new");
  seen.delete("grep");
  phase = "new";
  await ask(await create());
  phase = "other";
  await ask(await create("second"));
  assert.equal((await store.read(file.path)).body, "Human edit");
  assert.deepEqual(await store.list({ query: "Human edit" }), [{ path: file.path }]);
  const beforeCutover = count;
  await writeFile(join(cwd, "cutover"), "");
  const stale = await (await session.send("Use the new folder")).result({
    signal: AbortSignal.timeout(15000),
  });
  assert.notEqual(stale.status, "completed", JSON.stringify(stale));
  assert.equal(count, beforeCutover, "A session with a changed grant reached the model");
  console.log(
    "Verified native child continuity, human edit, sandbox persistence, Code Mode and denied access",
  );
} finally {
  if (server && server.exitCode === null && !server.signalCode) {
    const exit = once(server, "exit");
    server.kill();
    const timeout = setTimeout(() => server.kill("SIGKILL"), 6000);
    await exit;
    clearTimeout(timeout);
  }
  model.close();
  model.closeAllConnections();
  await rm(cwd, { recursive: true, force: true, maxRetries: 5 });
}
