import test from "node:test";
import assert from "node:assert/strict";
import { toolDetails } from "../src/inspection";

test("the session inspector never echoes shell, code or document contents", () => {
  const adapter = {
    identify: () => undefined,
    describe: () => undefined,
    participantText: () => undefined,
  };
  const secret = "sensitive-private-text";
  for (const name of [
    "bash",
    "read_file",
    "write_file",
    "workflow",
    "edit_file",
    "grep",
    "glob",
  ]) {
    const details = toolDetails(
      name,
      {
        command: "echo " + secret,
        filePath: "documents/example.md",
        js: secret,
        content: secret,
      },
      {
        stdout: secret,
        stderr: secret,
        content: secret,
        result: secret,
        exitCode: 0,
      },
      adapter,
    );
    assert.ok(details);
    assert.ok(!JSON.stringify(details).includes(secret));
  }
});

test("Eve's reported total stays separate from last prompt and cache reads", async () => {
  const { sessionMetrics } = await import("@melon/agent-contract");
  const latest = {
    inputTokens: 200,
    outputTokens: 20,
    cacheReadTokens: 100,
    cacheWriteTokens: 0,
  };
  const total = { ...latest, inputTokens: 900, outputTokens: 110 };
  const measured = sessionMetrics(total, [
    { usage: latest, modelId: "first" },
    { modelId: "pending" },
  ]);
  assert.deepEqual(measured, { requests: 2, total, own: latest, ownTokens: 220, latest, model: "first" });
  assert.equal(
    sessionMetrics({ ...total, inputTokens: 0, outputTokens: 0 }, []).total,
    undefined,
  );
});

test("failed calls expose actionable diagnostics without raw provider data", async () => {
  const { inspectFailure } = await import("@melon/agent-contract");
  const code = "ACTION_RESULT_FAILED";
  const id = "250bc38a-8a23-4ce3-b29f-474e1a204c4a";
  const validation = inspectFailure({
    code,
    id,
    name: "AI_InvalidToolInputError",
    message: 'platform: Instance does not match "tiktok".',
  });
  assert.match(validation.reason, /platform/);
  assert.equal(validation.id, id);
  assert.equal(validation.code, code);
  const workflow = inspectFailure({
    code,
    message: JSON.stringify({
      error:
        'ToolError: "eve__reply" is in your tool list; call it directly. (line 1)',
      calls: { private: "secret" },
    }),
  });
  assert.match(workflow.hint, /eve__reply directly/);
  assert.ok(!JSON.stringify(workflow).includes("secret"));
  const hidden = inspectFailure({
    code: "secret data",
    id: "secret",
    message: "private command: secret",
  });
  assert.ok(!JSON.stringify(hidden).includes("secret"));
  assert.match(
    inspectFailure({ code, message: "HTTP 429" }).reason,
    /rate limit/,
  );
});

test("workflow previews show catalog searches and Eve's nested call counts", async () => {
  const { workflowPreview } = await import("../src/tool-previews");
  const search = workflowPreview(
    {
      js: 'const found = await search({ query: "list available tools" }); return found;',
    },
    { result: { results: [], searched: 0 }, calls: {} },
  );
  assert.match(search.request!, /list available tools/);
  assert.equal(search.result, "0 matches · 0 searched");
  assert.equal(
    workflowPreview({}, { calls: { completed: 2, failed: 1 } }).result,
    "2 completed · 1 failed",
  );
});

test("shell previews show simple document listings but hide compound commands and file contents", async () => {
  const { shellPreview } = await import("../src/tool-previews");
  const command = "find /workspace/documents -type f 2>/dev/null | head -50";
  const stdout =
    "/workspace/documents/AGENTS.md\n/workspace/documents/CONTEXT.md\n";
  const listing = shellPreview({ command }, { stdout, exitCode: 0 });
  assert.equal(listing.request, command);
  assert.match(listing.result!, /2 paths\n.*AGENTS.md\n.*CONTEXT.md/);
  for (const unsafe of [
    command + "; echo private",
    "cat documents/file.md",
    "find documents/../private",
  ]) {
    const details = shellPreview(
      { command: unsafe },
      { stdout, stderr: "private" },
    );
    assert.doesNotMatch(JSON.stringify(details), /private|AGENTS.md/);
  }
  assert.doesNotMatch(
    shellPreview({ command }, { stdout: "private" }).result!,
    /private/,
  );
});

test("script references are distinct from recorded tool executions", async () => {
  const { workflowPreview } = await import("../src/tool-previews");
  const preview = workflowPreview(
    { js: 'await tools.example__lookup({query:"private"})' },
    {},
  );
  assert.equal(preview.request, "Tools referenced in the script\nlookup");
  assert.equal(preview.result, undefined);
});

test("delegated calls show the authorized question while running and the reply once settled", () => {
  const channel = {
    identify: () => undefined,
    describe: () => undefined,
    participantText: () => undefined,
    assignment: (_name: string, question: string, answer: unknown) => ({
      question, answer: typeof answer === "string" ? answer : undefined,
    }),
  };
  const input = { message: "Check prior campaigns", taskId: "internal-task" };
  const pending = toolDetails("specialist", input, undefined, channel, "agent");
  assert.deepEqual(pending, { request: input.message, result: undefined });
  const done = toolDetails("specialist", input, "Found one", channel, "agent");
  assert.deepEqual(done, { request: input.message, result: "Found one" });
  assert.equal(toolDetails("specialist", input, "reply", channel), undefined);
  const restricted = { ...channel, assignment: undefined };
  assert.equal(toolDetails("specialist", input, "reply", restricted, "agent")?.request, undefined);
});
