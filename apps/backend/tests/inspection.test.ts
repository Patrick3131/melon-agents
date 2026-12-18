import test from "node:test";
import assert from "node:assert/strict";
import { assignment, toolPreview } from "@melon/agent-runtime/inspection";
import { toolDetails } from "../src/inspection";
import { failureOutput, operatorPreview } from "@melon/agent-contract";

test("local workflow inspection keeps multiline source, results and the recorded failure", async () => {
  const { inspectFailure } = await import("@melon/agent-contract");
  const js = 'const out = await Promise.all([\n  search({query: "demo"}),\n  projects__read_file({})\n]);\nreturn out;';
  const error = "The program returned while a call was still pending. Await every call before returning.";
  const output = { error, calls: {} };
  const message = JSON.stringify(output);
  for (const recorded of [undefined, output]) {
    const details = operatorPreview("workflow", { js }, failureOutput(message, recorded));
    assert.equal(details.request, js);
    assert.deepEqual(JSON.parse(details.result!), output);
  }
  const code = "ACTION_RESULT_FAILED";
  assert.match(inspectFailure({ code, message }, true).reason, /pending/);
  assert.match(inspectFailure({ code, message: "ReferenceError: x is not defined (line 1)" }, true).hint, /tools\./);
  assert.match(inspectFailure({ code, message: "other failure" }, true).hint, /Output/);
  assert.equal(failureOutput("SyntaxError: unexpected token", undefined), "SyntaxError: unexpected token");
  assert.deepEqual(JSON.parse(operatorPreview("workflow", { js }, { result: 0, logs: ["ok"] }).result!), { result: 0, logs: ["ok"] });
});

test("operator inspection shows compound commands and both streams with secrets masked", () => {
  const command = "cd documents && cat brief.md | head -39";
  const stdout = "line\n".repeat(39);
  const output = { stdout, stderr: "bad path", exitCode: 1, truncated: false };
  const call = operatorPreview("bash", { command }, output);
  assert.equal(call.request, command);
  assert.deepEqual(JSON.parse(call.result!), output);
  const script = operatorPreview("workflow", { js: 'const token = "sensitive";\nreturn 1;' }, { logs: ["Bearer sensitive"] });
  assert.doesNotMatch(JSON.stringify(script), /sensitive/);
  assert.match(script.request!, /return 1/);
  assert.deepEqual(failureOutput("command failed", output), { error: "command failed", output });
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

test("local tool activity includes supplied crawl scripts and keeps delegation routing private", () => {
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
  assert.doesNotMatch(JSON.stringify(pending), /private/);
  assert.deepEqual(JSON.parse(crawl!.request!).scripts, ["private"]);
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
    script: "return 1", body: "visible", headers: { authorization: "private" },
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

test("unknown tool outputs retain JSON, Markdown and falsy values without private fields", () => {
  const result = toolPreview("future", {}, {
    text: "**Result**", details: [false, 0, null, { access_token: "private" }],
    evidence: { url: "https://example.org/?api_key=private", message: "OK" },
    reasoning: "private", prompt: "private",
  }).result!;
  assert.doesNotMatch(result, /private/);
  assert.deepEqual(JSON.parse(result).details.slice(0, 3), [false, 0, null]);
  assert.equal(JSON.parse(result).text, "**Result**");
  assert.equal(toolPreview("future", {}, "some text").result, "some text");
  assert.equal(toolPreview("future", {}, false).result, "false");
  assert.equal(toolPreview("future", {}, null).result, "null");
  assert.equal(toolPreview("future", {}, undefined).result, undefined);
});

test("inspection pages are bound to available redacted content, including long assignments", async () => {
  const { activityContent } = await import("../src/activity-content");
  const body = "🟢".repeat(68000) + " end";
  const result = toolPreview("new", {}, { text: body, token: "private" }).result!;
  const report = () => ({ agents: [{
    name: "test", status: "completed", assignments: [{ answer: body, question: body, original: body }],
    tools: [{ name: "new", status: "completed", result }],
  }] });
  const url = new URL("https://test.invalid/");
  const initial = activityContent(report(), url);
  assert.ok(initial && "agents" in initial);
  const tool = initial.agents[0].tools[0];
  assert.equal(tool.result?.length, 2400);
  assert.equal(tool.resultDetail?.lead, body.slice(0, 2400));
  assert.equal(initial.agents[0].assignments[0].answer?.length, 4000);
  url.searchParams.set("detail", tool.resultDetail!.key);
  let value = tool.result!;
  while (value.length < result.length) {
    url.searchParams.set("offset", String(value.length));
    const page = activityContent(report(), url);
    assert.ok(page && "text" in page && page.text.length <= 65536);
    value += page.text;
  }
  assert.equal(value, result);
  assert.doesNotMatch(value, /private/);
  assert.equal(activityContent({ agents: [] }, url), undefined);
  url.searchParams.set("offset", "-1");
  assert.equal(activityContent(report(), url), undefined);
});

test("Eve child deliveries attribute follow-ups without guessing from prompt wording", async () => {
  const { emptySessionView, foldEvents } = await import("eve/events");
  const { delegatedTurns } = await import("@melon/agent-contract/eve-events");
  function view(facts: { type: string; data: object; scope?: object }[]) {
    const events = facts.map((fact, line) => ({
      ...fact, meta: { position: { line, index: 0 }, at: "2026-12-17T23:00:00Z", endOfLine: true },
    }));
    return foldEvents(emptySessionView(), events);
  }
  const questions = ["Review **A**", "Check B"];
  const parent = view(questions.flatMap((message, i) => [
    { type: "call.requested", data: { callId: "c" + i, owner: { turnId: "parent" },
      capability: { kind: "agent", name: "research" }, input: { message } } },
    ...(!i ? [{ type: "child.opened", data: { sessionId: "child", owner: { callId: "c0" }, name: "research", stream: "local" } }] : []),
    { type: "child.sent", data: { sessionId: "child", callId: "c" + i, childDeliveryId: "d" + i } },
  ]));
  const child = view(questions.flatMap((_, i) => {
    const turnId = "t" + i, deliveryId = "d" + i, partId = "p" + i;
    return [
      { type: "delivery.admitted", data: { deliveryId } },
      { type: "turn.started", data: { turnId, cause: { deliveryId }, follows: i ? "t0" : null } },
      { type: "delivery.consumed", data: { deliveryId, turnId, parts: [{ kind: "text", text: "Envelope " + i }] } },
      { type: "content.completed", scope: { turnId }, data: { partId, kind: "text", phase: "reply", value: "Answer " + i } },
      { type: "turn.settled", data: { turnId, outcome: "completed", reply: [partId] } },
    ];
  }));
  const items = delegatedTurns(child, parent, "child", "Lead", (q, r) => assignment("research", q, r));
  assert.deepEqual(items.map(item => item.question), questions);
  assert.deepEqual(items.map(item => item.original), ["Envelope 0", "Envelope 1"]);
  assert.deepEqual(items.map(item => item.answer), ["Answer 0", "Answer 1"]);
  assert.ok(items.every(item => item.caller === "Lead"));
  assert.deepEqual(delegatedTurns(child, parent, "child", "Lead", () => undefined), []);
});
