import assert from "node:assert/strict";
import test from "node:test";
import { codexModel } from "../models/codex";
import { codexEnvironment } from "../models/config";
import { configureProvider, delegatedModel, selectModel } from "../models/model";

test("Codex returns tool proposals to Eve and cannot choose an unavailable tool", async () => {
  const model = codexModel("gpt-6.3-astra", "medium", async (id, effort) => {
    assert.equal(id, "gpt-6.3-astra");
    assert.equal(effort, "medium");
    return { text: "", tool: "research", arguments: '{"task":"example"}' };
  });
  assert.equal("OPENAI_COMPATIBLE_API_KEY" in codexEnvironment(), false);
  const result = await model.doGenerate({
    prompt: [], tools: [{ type: "function", name: "research", inputSchema: { type: "object" } }],
  });
  assert.equal(result.finishReason.unified, "tool-calls");
  assert.equal(result.content[0].type, "tool-call");
  await assert.rejects(async () => model.doGenerate({ prompt: [] }), /Unknown Codex tool/);
});

test("Codex stays off OpenCode while the delegated model receives its configured reasoning", async t => {
  const env = process.env;
  const sdk = globalThis as typeof globalThis & {
    AI_SDK_DEFAULT_PROVIDER?: { languageModel(id: string): { doGenerate(args: object): Promise<unknown> } };
  };
  const previous = sdk.AI_SDK_DEFAULT_PROVIDER;
  t.after(() => {
    process.env = env;
    if (previous) sdk.AI_SDK_DEFAULT_PROVIDER = previous;
    else delete sdk.AI_SDK_DEFAULT_PROVIDER;
  });
  process.env = {
    OPENAI_COMPATIBLE_BASE_URL: "https://opencode.ai/zen/go/v1",
    OPENAI_COMPATIBLE_API_KEY: "fixture",
    OPENAI_COMPATIBLE_MODEL: "deepseek-v4.1-flash",
    OPENAI_COMPATIBLE_REASONING_EFFORT: "max",
  };
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(String(url), "https://opencode.ai/zen/go/v1/chat/completions");
    const body = JSON.parse(String(init.body));
    assert.equal(body.model, "deepseek-v4.1-flash");
    assert.equal(body.reasoning_effort, "max");
    return Response.json({ choices: [{ index: 0, message: { role: "assistant", content: "ok" }, finish_reason: "stop" }] });
  });
  const lead = "codex/gpt-6.3-astra";
  configureProvider([lead, "deepseek-v4.1-flash"]);
  const selected = selectModel("lead", lead);
  assert.ok(typeof selected === "object");
  assert.equal(selected.model.provider, "codex");
  const child = delegatedModel(lead, "deepseek-v4.1-flash");
  await sdk.AI_SDK_DEFAULT_PROVIDER!.languageModel(child).doGenerate({ prompt: [] });
});
