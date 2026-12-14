import test from "node:test";
import assert from "node:assert/strict";
import * as pi from "@melonlabs/melon-data";
import { researchTools } from "../src/research";
import { providerConfig } from "../src/config";
const tools = researchTools(providerConfig({}));

test("the public Eve registry derives names and descriptions from Pi", () => {
  const definitions = [
    pi.webAnswerToolDefinition,
    pi.searxngToolDefinition,
    pi.redditDefinition,
    pi.adLibrarySearchDefinition,
    pi.socialProfileDefinition,
    pi.socialProfilePostsDefinition,
    pi.socialPostDefinition,
    pi.youtubeChannelDefinition,
    pi.youtubeSearchDefinition,
    pi.youtubeVideoDefinition,
    pi.youtubeTranscriptDefinition,
  ];
  assert.deepEqual(tools.map((t) => t.name).sort(), definitions.map((t) => t.name).sort());
  for (const def of definitions) {
    const t = tools.find((v) => v.name === def.name)!;
    assert.equal(t.description, def.description);
    assert.equal(t.inputSchema.type, "object");
    assert.ok(t.inputSchema.properties);
  }
  assert.equal(tools.length, 11);
});
test("flattened Eve tool inputs still enforce Pi's exclusive variants before IO", async () => {
  const signal = new AbortController().signal;
  for (const [name, args] of [
    ["youtube_video", { video_id: "bad" }],
    ["social_profile_posts", { scan_id: "scan", username: "abc" }],
    ["ad_library", { platform: "unknown" }],
    ["reddit", { action: "invented" }],
  ] as const) {
    const result = await tools.find((t) => t.name === name)!.run(args, signal);
    assert.match(result.note!, /Invalid parameters/);
  }
});
