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
