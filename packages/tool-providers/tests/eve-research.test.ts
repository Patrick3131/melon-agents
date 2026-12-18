import assert from "node:assert/strict";
import test from "node:test";
import { melonResearchTools, providerConfig } from "../src/research-web";

test("Eve exposes only configured, selected public research groups", () => {
  const config = providerConfig({ DISCOVERY_BASE_URL: "https://discovery.invalid" });
  assert.deepEqual(Object.keys(melonResearchTools(["reddit"], config)), ["reddit"]);
  const tools = melonResearchTools(["youtube", "web"], config);
  assert.deepEqual(Object.keys(tools).sort(), [
    "web_answer", "youtube_channel", "youtube_search", "youtube_transcript", "youtube_video",
  ]);
  assert.deepEqual(melonResearchTools(["reddit", "youtube"], providerConfig({})), {});
  for (const tool of Object.values(tools)) {
    assert.ok(tool.description);
    assert.ok("type" in tool.inputSchema && tool.inputSchema.type === "object");
  }
});

test("Eve and Pi share the Reddit preview while workflows keep full discussions", async t => {
  const { formatReddit } = await import("@melonlabs/melon-data");
  const config = providerConfig({ DISCOVERY_BASE_URL: "https://discovery.invalid" });
  const tool = melonResearchTools(["reddit"], config).reddit as unknown as {
    execute: (input: object, ctx: object) => Promise<Parameters<typeof formatReddit>[0]>;
    toModelOutput: (raw: unknown) => { value: string };
  };
  t.mock.method(globalThis, "fetch", async () => Response.json({
    schema_version: "reddit.v1", source: "reddit_oauth",
    posts: [{ title: "Test", body: "detail ".repeat(600) + "raw-only", url: "https://example.com/a" }],
  }));
  const raw = await tool.execute({ action: "search", query: "test" }, { abortSignal: AbortSignal.timeout(2000) });
  assert.match(JSON.stringify(raw), /raw-only/);
  const preview = tool.toModelOutput(raw).value;
  assert.equal(preview, formatReddit(raw));
  assert.doesNotMatch(preview, /raw-only/);
});
