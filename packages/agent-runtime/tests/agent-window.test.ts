import assert from "node:assert/strict";
import test from "node:test";
import { delegatedSelection, delegatedModel, configureProvider, configuredWindow, roleSettings, selectModel } from "@melon/agent-runtime";

test("the inspector respects model overrides, inherited settings and actual provider effort", t => {
  const saved = process.env;
  t.after(() => { process.env = saved; });
  process.env = {
    OPENAI_COMPATIBLE_BASE_URL: "https://opencode.ai/v1",
    OPENAI_COMPATIBLE_API_KEY: "private-fixture",
    OPENAI_COMPATIBLE_MODEL: "primary",
    OPENAI_COMPATIBLE_CONTEXT_WINDOW: "123456",
    OPENAI_COMPATIBLE_REASONING_EFFORT: "high",
  };
  const models = { subagents: { same: undefined, different: "other", chosen: "primary" } };
  const settings = { model: "primary", reasoning: "high", reasoningSource: "explicit", contextWindow: 123456 };
  assert.deepEqual(roleSettings(models), { ...settings, modelSource: "default" });
  assert.deepEqual(roleSettings(models, "same"), { ...settings, modelSource: "inherited", reasoningSource: "inherited" });
  assert.deepEqual(roleSettings(models, "chosen"), { ...settings, modelSource: "explicit" });
  assert.equal(roleSettings(models, "different")?.contextWindow, undefined);
  assert.equal(roleSettings(models, "unpublished"), undefined);
  const codex = { ...models, lead: "codex/alternate" };
  assert.deepEqual(roleSettings(codex), {
    model: codex.lead, modelSource: "explicit", reasoning: "medium", reasoningSource: "default", contextWindow: 64000,
  });
  assert.deepEqual(roleSettings(codex, "chosen"), { ...settings, modelSource: "explicit" });
  process.env.OPENAI_COMPATIBLE_BASE_URL = "https://other.invalid";
  assert.deepEqual(roleSettings(models), {
    model: "primary", modelSource: "default", reasoningSource: "default", contextWindow: 123456,
  });
  process.env.OPENAI_COMPATIBLE_CONTEXT_WINDOW = "unusable";
  assert.equal(roleSettings(models), undefined);
});

test("the deployment window applies independently to each compatible model session", t => {
  const saved = { ...process.env };
  t.after(() => { process.env = saved; });
  Object.assign(process.env, {
    OPENAI_COMPATIBLE_BASE_URL: "https://opencode.ai/zen/go/v1",
    OPENAI_COMPATIBLE_API_KEY: "fixture",
    OPENAI_COMPATIBLE_MODEL: "deepseek-v4.1-flash",
    OPENAI_COMPATIBLE_CONTEXT_WINDOW: "256000",
  });
  const id = "openai-compatible/deepseek-v4.1-flash";
  assert.deepEqual(delegatedSelection("codex/gpt-6.3-astra", "deepseek-v4.1-flash"), {
    model: id, modelContextWindowTokens: 256000,
  });
  for (const session of ["lead", "creator", "brand", "contact", "investigator"]) {
    const selection = selectModel(session);
    assert.ok(typeof selection === "object");
    assert.equal(selection.modelContextWindowTokens, 256000);
  }
  assert.equal(configuredWindow(id), 256000);
  assert.equal(configuredWindow("other"), undefined);
  for (const invalid of ["0", "nan", "-20", "2.5", "1000001"]) {
    process.env.OPENAI_COMPATIBLE_CONTEXT_WINDOW = invalid;
    assert.throws(() => selectModel("lead"));
  }
  delete process.env.OPENAI_COMPATIBLE_CONTEXT_WINDOW;
  assert.equal(configuredWindow(id), 64000);
});

test("only OpenCode receives hashed session headers on direct and delegated requests", async t => {
  const saved = { ...process.env };
  const sdk = globalThis as typeof globalThis & {
    AI_SDK_DEFAULT_PROVIDER?: { languageModel(id: string): { doGenerate(args: object): Promise<unknown> } };
  };
  const previous = sdk.AI_SDK_DEFAULT_PROVIDER;
  t.after(() => {
    process.env = saved;
    if (previous) sdk.AI_SDK_DEFAULT_PROVIDER = previous;
    else delete sdk.AI_SDK_DEFAULT_PROVIDER;
  });
  const headers: (string | null)[] = [];
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    headers.push(new Headers(init.headers).get("x-opencode-session"));
    return Response.json({ choices: [{ index: 0, message: { role: "assistant", content: "ok" }, finish_reason: "stop" }] });
  });
  const options = { prompt: [], providerOptions: { gateway: { sessionId: "conversation" } } };
  for (const host of ["opencode.ai", "other.example"]) {
    Object.assign(process.env, {
      OPENAI_COMPATIBLE_BASE_URL: "https://" + host + "/v1",
      OPENAI_COMPATIBLE_API_KEY: "fixture",
      OPENAI_COMPATIBLE_MODEL: "demo",
      OPENAI_COMPATIBLE_CONTEXT_WINDOW: "256000",
    });
    configureProvider();
    const direct = selectModel("lead");
    assert.ok(typeof direct === "object");
    await direct.model.doGenerate(options);
    const child = sdk.AI_SDK_DEFAULT_PROVIDER!.languageModel("openai-compatible/demo");
    await child.doGenerate(options);
    await child.doGenerate(options);
  }
  assert.match(headers[0]!, /^[a-f0-9]{64}$/);
  assert.match(headers[1]!, /^[a-f0-9]{64}$/);
  assert.notEqual(headers[0], headers[1]);
  assert.equal(headers[1], headers[2]);
  assert.deepEqual(headers.slice(3), [null, null, null]);
});

test("lead and specialist overrides stay on the configured provider", t => {
  const saved = process.env;
  const sdk = globalThis as typeof globalThis & {
    AI_SDK_DEFAULT_PROVIDER?: { languageModel(id: string): { modelId: string } };
  };
  const previous = sdk.AI_SDK_DEFAULT_PROVIDER;
  t.after(() => {
    process.env = saved;
    if (previous) sdk.AI_SDK_DEFAULT_PROVIDER = previous;
    else delete sdk.AI_SDK_DEFAULT_PROVIDER;
  });
  process.env = {};
  assert.equal(selectModel("a", "provider/lead").model.modelId, "provider/lead");
  assert.equal(delegatedModel("provider/lead"), "provider/lead");
  assert.equal(delegatedModel("provider/lead", "other/child"), "other/child");
  Object.assign(process.env, {
    OPENAI_COMPATIBLE_BASE_URL: "https://example.test/v1",
    OPENAI_COMPATIBLE_API_KEY: "fixture",
    OPENAI_COMPATIBLE_MODEL: "default",
  });
  configureProvider(["lead", "child"]);
  const lead = selectModel("a", "lead");
  assert.ok(typeof lead === "object");
  assert.equal(lead.model.modelId, "lead");
  assert.equal(lead.modelContextWindowTokens, undefined);
  const parent = "openai-compatible/lead";
  for (const id of [undefined, "child"]) {
    const model = delegatedModel(parent, id);
    assert.equal(sdk.AI_SDK_DEFAULT_PROVIDER!.languageModel(model).modelId, id ?? "lead");
  }
});

test("local Codex leads provide a separate Eve compaction budget", t => {
  const saved = process.env;
  t.after(() => { process.env = saved; });
  process.env = { MELON_CODEX_CONTEXT_WINDOW: "96000", OPENAI_COMPATIBLE_CONTEXT_WINDOW: "256000" };
  const id = "codex/gpt-6.3-astra";
  const value = selectModel("lead", id);
  assert.ok(typeof value === "object");
  assert.equal(value.modelContextWindowTokens, 96000);
  assert.equal(configuredWindow(id), 96000);
  process.env.MELON_CODEX_CONTEXT_WINDOW = "0";
  assert.throws(() => selectModel("lead", id), /positive token count/);
});

test("Eve web summaries use low effort independently of main OpenCode calls", async t => {
  const { webCompaction } = await import("../models/model");
  const saved = process.env;
  t.after(() => { process.env = saved; });
  process.env = {
    OPENAI_COMPATIBLE_BASE_URL: "https://opencode.ai/zen/go/v1",
    OPENAI_COMPATIBLE_API_KEY: "fixture", OPENAI_COMPATIBLE_MODEL: "deepseek-v4.1-flash",
    OPENAI_COMPATIBLE_REASONING_EFFORT: "max",
  };
  const efforts: string[] = [];
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    efforts.push(JSON.parse(String(init.body)).reasoning_effort);
    return Response.json({ choices: [{ index: 0, message: { role: "assistant", content: "ok" }, finish_reason: "stop" }] });
  });
  assert.deepEqual(webCompaction("other"), {});
  const primary = selectModel("test");
  assert.ok(typeof primary === "object");
  await primary.model.doGenerate({ prompt: [] });
  const sdk = globalThis as typeof globalThis & {
    AI_SDK_DEFAULT_PROVIDER?: { languageModel(id: string): { doGenerate(args: object): Promise<unknown> } };
  };
  const previous = sdk.AI_SDK_DEFAULT_PROVIDER;
  t.after(() => {
    if (previous) sdk.AI_SDK_DEFAULT_PROVIDER = previous;
    else delete sdk.AI_SDK_DEFAULT_PROVIDER;
  });
  configureProvider();
  const summary = webCompaction("openai-compatible/deepseek-v4.1-flash").compaction!;
  assert.equal(typeof summary.model, "string");
  await sdk.AI_SDK_DEFAULT_PROVIDER!.languageModel(summary.model).doGenerate({ prompt: [] });
  assert.deepEqual(efforts, ["max", "low"]);
});

test("model requests omit schedule transports and preserve real discovery", async t => {
  const saved = { ...process.env };
  t.after(() => { process.env = saved; });
  Object.assign(process.env, {
    OPENAI_COMPATIBLE_BASE_URL: "https://example.invalid",
    OPENAI_COMPATIBLE_API_KEY: "test",
    OPENAI_COMPATIBLE_MODEL: "demo",
  });
  const seen: string[][] = [];
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    const names = body.tools.map((tool: {function: {name: string}}) => tool.function.name);
    seen.push(names);
    const workflow = body.tools[names.indexOf("workflow")].function;
    assert.equal(JSON.stringify(workflow).includes("search("), names.includes("eve__search"));
    assert.equal(workflow.description.includes("specialist agents directly"), names.includes("agent"));
    return Response.json({ choices: [{ index: 0, message: { role: "assistant", content: "ok" }, finish_reason: "stop" }] });
  });
  const selected = selectModel("lead", undefined, new Set(["jobs"]));
  assert.ok(typeof selected === "object");
  for (const names of [["jobs","read"], ["jobs","read","eve__search","agent"]]) {
    const tools = names.map(name => ({type:"function" as const, name, inputSchema:{type:"object" as const}}));
    await selected.model.doGenerate({ prompt: [], tools: [...tools, {
      type: "function", name: "workflow", description: "search()",
      inputSchema: { type: "object", properties: { js: { type: "string", description: "search()" } } },
    }] });
  }
  assert.deepEqual(seen, [["read","workflow"],["read","eve__search","agent","workflow"]]);
});

test("host and specialist workflows leave discovery to the active Eve catalog", async () => {
  const { default: specialist, workflowTool, workflowGuide } = await import("@melon/agent-runtime/workflow");
  const lead = workflowTool(["team__research"]);
  assert.match(lead.description, /specialist agents directly/);
  for (const tool of [specialist, lead]) {
    const schema = tool.inputSchema["~standard"].jsonSchema.input({ target: "draft-2020-12" });
    assert.doesNotMatch(JSON.stringify([tool.description, schema, workflowGuide]), /\bsearch\(/);
    assert.deepEqual(schema.required, ["js"]);
    assert.equal(schema.additionalProperties, false);
  }
});

test("lead and nested requests adapt hints to current namespaced tools without modifying history", async t => {
  const { sandboxTools } = await import("@melon/agent-runtime/sandbox-tools");
  const sdk = globalThis as typeof globalThis & {
    AI_SDK_DEFAULT_PROVIDER?: { languageModel(id: string): { doGenerate(args: object): Promise<unknown> } };
  };
  const env = process.env;
  const previous = sdk.AI_SDK_DEFAULT_PROVIDER;
  t.after(() => {
    process.env = env;
    if (previous) sdk.AI_SDK_DEFAULT_PROVIDER = previous;
    else delete sdk.AI_SDK_DEFAULT_PROVIDER;
  });
  process.env = {
    OPENAI_COMPATIBLE_BASE_URL: "https://example.invalid",
    OPENAI_COMPATIBLE_API_KEY: "test",
    OPENAI_COMPATIBLE_MODEL: "demo",
  };
  configureProvider();
  const systems: string[] = [];
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    const { messages } = JSON.parse(String(init.body));
    systems.push(messages[0].content);
    return Response.json({ choices: [{ index: 0, message: { role: "assistant", content: "ok" }, finish_reason: "stop" }] });
  });
  const prompt = [{ role: "system" as const, content: "Mission" }];
  const tools = ["team__bash", "team__workflow", "team__read_file", "team__glob", "team__grep",
    "team__workspace_database", "eve__search", "eve__skill", "team__research"].map(name => ({
    type: "function" as const, name,
    description: name === "team__bash" ? sandboxTools.bash.description : "",
    inputSchema: { type: "object" as const, ...(name === "team__research" && {
      properties: { message: { type: "string" as const }, taskId: { type: "string" as const } },
    }) },
  }));
  const lead = selectModel("lead", undefined, new Set(["team__workspace_database"]));
  await lead.model.doGenerate({ prompt, tools });
  const nested = sdk.AI_SDK_DEFAULT_PROVIDER!.languageModel("openai-compatible/demo");
  await nested.doGenerate({ prompt, tools });
  await nested.doGenerate({ prompt, tools: [{ ...tools[0], description: "Bash without confirmed interpreters" }] });
  await nested.doGenerate({ prompt, tools, toolChoice: { type: "none" } });
  assert.equal(prompt[0].content, "Mission");
  assert.doesNotMatch(systems[0], /SQLite/);
  assert.match(systems[1], /SQLite/);
  for (const system of systems.slice(0, 2)) {
    assert.match(system, /^Mission/);
    for (const hint of ["python3", "js-exec", "Workflow", "Find existing work", "Discover", "skills", "Delegate"])
      assert.equal(system.split(hint).length, 2, hint);
  }
  for (const system of systems.slice(2))
    assert.doesNotMatch(system, /python3|js-exec|Workflow|Discover|skills|Delegate|SQLite|scratch/);
});
