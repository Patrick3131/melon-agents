import { advertiserSample } from "../src/research/advertisers";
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


test("keyword results retain distinct buyers at the front of the result", () => {
  const ads = ["Market","Market","Market","Market","A","A","B","B","C","D"].map((advertiser, i) => ({
    advertiser, id: String(i), active: true, body: "x".repeat(900),
    landing: i === 9 ? undefined : "https://www.shop.example/item?token=omit",
  }));
  const rows = advertiserSample([...ads, ads[0], { id: "inactive", active: false }], "DE");
  assert.equal(rows.length, 10);
  assert.deepEqual(rows.slice(0, 5).map(r => r.title), ["Market","A","B","C","D"]);
  assert.match(rows[0].excerpt.slice(0, 320), /Active · DE · shop.example · Market/);
  assert.doesNotMatch(JSON.stringify(rows), /token=omit/);
  assert.equal(rows[4].url, "https://www.facebook.com/ads/library/?id=9");
  assert.equal(advertiserSample([{id:"1"}], "DE").length, 0);
  assert.deepEqual(advertiserSample([], "DE"), []);
});

test("Web Answer preserves the synthesis with or without cited links", async t => {
  const web = researchTools(providerConfig({ DISCOVERY_BASE_URL: "https://discovery.example" }))
    .find(tool => tool.name === "web_answer")!;
  const query = "What does this creator cover?";
  const answer = "Her series follows family recipes and cooking traditions.";
  const link = { url: "https://creator.example/about", title: "About" };
  let requests = 0;
  t.mock.method(globalThis, "fetch", async (url: string) => {
    assert.equal(url, "https://discovery.example/v1/web-answer");
    requests++;
    return Response.json({
      id: "fixture", query, answer: requests === 3 ? answer.repeat(400) : answer,
      provider: "codex_cli", source_type: "search_results", model: "fixture",
      sources: requests === 1 ? [link] : [], searches: [], gaps: [],
      timings: { queue_ms: 0, agent_ms: 1, total_ms: 1 },
    });
  });
  const ask = () => web.run({ query }, AbortSignal.timeout(2000));
  const result = await ask();
  assert.equal(result.content, answer);
  assert.equal(result.rows[0].url, link.url);
  const withoutLinks = await ask();
  assert.deepEqual(withoutLinks.rows, []);
  assert.equal(withoutLinks.content, answer);
  assert.equal((await ask()).content, answer.repeat(400));
  assert.equal(requests, 3);
});

test("Pi owns transcript defaults, timestamped windows and continuation", async t => {
  const tool = researchTools(providerConfig({ DISCOVERY_BASE_URL: "https://discovery.example" }))
    .find(tool => tool.name === "youtube_transcript")!;
  const video_id = "abcdefghijk";
  const text = "🍞 recipes\n".repeat(3000) + "last line";
  const segments = [{ start_ms: 0, duration_ms: 400, text: "First" },
    { start_ms: 450, duration_ms: 700, text: "Second" }];
  const requests: Record<string, unknown>[] = [];
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    const input = JSON.parse(String(init.body));
    requests.push(input);
    const timed = input.format === "segments";
    const truncated = timed && !input.start_ms;
    return Response.json({
      video_id, title: "Test", channel: "Test", channel_id: null, duration_s: 9,
      language: "de", language_kind: "manual", available_languages: ["de"],
      segments: timed ? [segments[truncated ? 0 : 1]] : [], text: timed ? null : text,
      truncated, cached: false, next_start_ms: truncated ? 450 : null, window_start_ms: input.start_ms ?? 0,
    });
  });
  const run = (input = {}) => tool.run({ video_id, ...input }, AbortSignal.timeout(2000));
  const full = await run();
  assert.equal(requests[0].max_chars, 300000);
  assert.equal(full.transcript?.text, text);
  const input = { format: "segments", language: "de", max_chars: 6000 };
  const first = await run(input);
  assert.equal(requests[1].max_chars, 6000);
  assert.equal(requests[1].language, "de");
  assert.equal(first.transcript?.next_start_ms, 450);
  const second = await run({ ...input, start_ms: first.transcript?.next_start_ms });
  assert.equal(requests[2].start_ms, 450);
  assert.deepEqual([...first.transcript!.segments, ...second.transcript!.segments], segments);
  assert.equal(second.transcript?.truncated, false);
});
