import test from "node:test";
import assert from "node:assert/strict";
import { assignment, toolPreview } from "@melon/agent-runtime/inspection";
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
  assert.doesNotMatch(toolDetails("specialist", input, "reply", channel)?.request ?? "", /internal-task|prior campaigns/);
  const restricted = { ...channel, assignment: undefined };
  assert.equal(toolDetails("specialist", input, "reply", restricted, "agent")?.request, undefined);
});

test("research activity shows the assignment and crawl sources without raw execution data", () => {
  const channel = {
    identify: () => undefined,
    describe: () => undefined,
    participantText: () => undefined,
    assignment,
  };
  const pending = toolDetails("web_researcher", { message: "Review this site", taskId: "private" }, undefined, channel, "agent");
  assert.equal(pending?.request, "Review this site");
  const url = "https://example.com/products";
  const crawl = toolDetails("crawl", { urls: [url], scripts: ["private"] },
    { rows: [{ url, title: "Products", excerpt: "Literature screening" }], next: "private" }, channel);
  assert.deepEqual(JSON.parse(crawl!.request!).urls, [url]);
  assert.match(crawl?.result ?? "", /Literature screening/);
  assert.doesNotMatch(JSON.stringify({ pending, crawl }), /private/);
});

test("crawl previews retain supplied options, including nested false and zero values", () => {
  const request = toolPreview("crawl", {
    urls: ["https://example.com"],
    deepCrawl: { strategy: "bfs", maxDepth: 2, maxPages: 30, includeExternal: false },
    maxCharsPerPage: 12000, returnMode: "inline", waitFor: 0, save: false,
    egressSession: "private",
  }, undefined).request!;
  assert.match(request, /"strategy": "bfs"/);
  assert.match(request, /"maxDepth": 2/);
  assert.match(request, /"maxPages": 30/);
  assert.match(request, /"includeExternal": false/);
  const settings = JSON.parse(request);
  assert.equal(settings.maxCharsPerPage, 12000);
  assert.equal(settings.returnMode, "inline");
  assert.equal(settings.save, false);
  assert.equal(settings.waitFor, 0);
  assert.doesNotMatch(request, /private|bypassCache|object Object/);
  const interaction = toolPreview("crawl_interact", {
    actions: [{ type: "evaluate", script: "private" }], scripts: ["private"],
  }, undefined).request!;
  assert.match(interaction, /evaluate/);
  assert.doesNotMatch(interaction, /private/);
});

test("running calls show supplied parameters without registering tools or fields", () => {
  const channel = {
    identify: () => undefined,
    describe: () => undefined,
    participantText: () => undefined,
  };
  const input = { action: "set", profiles: ["https://www.linkedin.com/company/example"] };
  const manage = toolDetails("manage", input, undefined, channel);
  assert.deepEqual(JSON.parse(manage!.request!), input);
  const future = { newOption: [{ count: 0, selected: false, filters: [], after: null }] };
  const details = toolDetails("future_tool", future, undefined, channel);
  assert.deepEqual(JSON.parse(details!.request!), future);
  assert.equal(toolDetails("empty", {}, undefined, channel)?.request, "{}");
  const sensitive = { ...future, items: [{ api_key: "private", sessionId: "private",
    script: "private", body: "private", headers: { custom: "private" },
    url: "https://example.com/?token=private", refreshToken: "private" }] };
  assert.doesNotMatch(JSON.stringify(toolDetails("future_tool", sensitive, undefined, channel)), /private/);
  const restricted = { ...channel, tool: () => ({ summary: "Restricted details" }) };
  assert.equal(toolDetails("restricted", input, undefined, restricted)?.request, undefined);
});

test("ad library diagnostics recover safe SDK errors from Eve", async () => {
  const { inspectFailure } = await import("@melon/agent-contract");
  const code = "ACTION_RESULT_FAILED";
  const id = "250bc38a-8a23-4ce3-b29f-474e1a204c4a";
  const prefix = "AdLibraryClientError: Ad library request failed (invalid_request).";
  const message = prefix + " LinkedIn end_date must be before today (UTC). Use 2026-12-16 or earlier. Request: " + id + ".";
  assert.deepEqual(inspectFailure({ code, message }), {
    reason: "LinkedIn end_date must be before today (UTC).",
    hint: "Use 2026-12-16 or earlier.",
    code: "INVALID_REQUEST",
    id,
  });
  assert.match(inspectFailure({ code, message: prefix }).reason, /rejected/);
  assert.ok(!JSON.stringify(inspectFailure({ code, message: prefix + " Invalid value for secret." })).includes("secret"));
});
