import { advertiserSample } from "../src/research/advertisers";
import test from "node:test";
import assert from "node:assert/strict";
import * as pi from "@melonlabs/melon-data";
import { researchTools } from "../src/research";
import { providerConfig } from "../src/config";
import { dataToolMetadata, type DataTool } from "../src/providers/melon-data/metadata";
import { withWebTools } from "../src/web";
const tools = researchTools(providerConfig({}));

test("new Pi tools inherit portable guidance without per-tool registration", () => {
  const tool = {
    name: "example", description: "Lookup.", parameters: { type: "object" },
    namespace: { instructions: "Respect limits." }, promptSnippet: "Lookup by ID.",
    promptGuidelines: ["Respect limits.", "Reuse results."],
  };
  assert.deepEqual(dataToolMetadata(tool), {
    name: "example", description: "Lookup. Lookup by ID. Respect limits. Reuse results.", inputSchema: tool.parameters,
  });
  assert.match(dataToolMetadata({ ...tool, promptGuidelines: undefined }).description, /Lookup by ID/);
});

test("research and audit tools share the Pi metadata adapter", async () => {
  const config = providerConfig({
    DISCOVERY_BASE_URL: "https://discovery.test", SEARXNG_URL: "https://search.test",
    MELON_CRAWL_URL: "https://crawl.test",
  });
  const registry = researchTools(config);
  const definitions: DataTool[] = [
    pi.webAnswerToolDefinition,
    pi.redditDefinition,
    pi.adLibrarySearchDefinition,
    pi.socialProfileDefinition,
    pi.socialProfilePostsDefinition,
    pi.socialPostDefinition,
    pi.youtubeChannelDefinition,
    pi.youtubeSearchDefinition,
    pi.youtubeVideoDefinition,
    pi.youtubeTranscriptDefinition,
    pi.crawlToolDefinition,
    pi.crawlReadToolDefinition,
    pi.crawlInteractToolDefinition,
  ];
  assert.deepEqual(registry.map((t) => t.name).sort(), definitions.map((t) => t.name).sort());
  for (const def of definitions) {
    const t = registry.find((v) => v.name === def.name)!;
    if (def === pi.crawlToolDefinition || def === pi.crawlReadToolDefinition) {
      // The Eve host supplies session-scoped paths and may lack Pi's fallback.
      assert.doesNotMatch(t.description, /fallback=true/);
      assert.match(t.description, /path/);
    } else {
      assert.ok(t.description.startsWith(def.description));
      for (const line of [def.promptSnippet, ...(def.promptGuidelines ?? [])])
        if (line) assert.ok(t.description.includes(line), def.name);
    }
    assert.doesNotMatch(t.description, /Browser interaction requires approval/);
    assert.equal(t.inputSchema.type, "object");
    assert.ok(t.inputSchema.properties);
  }
  await withWebTools("metadata", async audit => {
    for (const tool of audit.filter(t => t.name !== "inspect_page")) {
      assert.equal(tool.description, registry.find(t => t.name === tool.name)?.description);
    }
  }, config);
});
test("flattened Eve tool inputs still enforce the SDK's exclusive variants before IO", async () => {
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
      sources: requests === 1 ? [link] : [], searches: [], gaps: requests === 2 ? ["missing date"] : [],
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
  assert.match(withoutLinks.note!, /missing date/);
  assert.equal((await ask()).content, answer.repeat(400));
  assert.equal(requests, 3);
});

test("transcripts preserve full text and forward explicit paging options", async t => {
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
  assert.equal(full.transcript?.text, text);
  const input = { format: "segments", language: "de", max_chars: 6000 };
  const first = await run(input);
  assert.equal(requests[1].max_chars, 6000);
  assert.equal(requests[1].language, "de");
  assert.equal(first.transcript?.next_start_ms, 450);
  assert.match(first.note!, /start_ms=450/);
  const second = await run({ ...input, start_ms: first.transcript?.next_start_ms });
  assert.equal(requests[2].start_ms, 450);
  assert.deepEqual([...first.transcript!.segments, ...second.transcript!.segments], segments);
  assert.equal(second.transcript?.truncated, false);
  assert.equal(second.note, undefined);
});

test("Eve and the SDK send identical research requests without host-specific defaults", async t => {
  const env = { DISCOVERY_BASE_URL: "https://discovery.example" };
  const registry = researchTools(providerConfig(env));
  const requests: unknown[] = [];
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    requests.push(JSON.parse(String(init.body)));
    return Response.json({ schema_version: "reddit.v1", source: "reddit_oauth", posts: [], comments: [] });
  });
  const signal = AbortSignal.timeout(2000);
  for (const input of [{ action: "search", query: "fixture" }, { action: "thread", post_id: "abc", max_comments: 0 }] as const) {
    await pi.fetchReddit(input, signal, { env });
    await registry.find(tool => tool.name === "reddit")!.run(input, signal);
  }
  assert.equal(requests.length, 4);
  assert.deepEqual(requests[1], requests[0]);
  assert.deepEqual(requests[3], requests[2]);
});

test("social research preserves SDK scan handles and failure guidance", async t => {
  const env = { DISCOVERY_BASE_URL: "https://discovery.test" };
  const tool = researchTools(providerConfig(env)).find(t => t.name === "social_profile_posts")!;
  const signal = AbortSignal.timeout(3000);
  const scan_id = "e2c9b520-ad3f-4d4f-9c21-33f6fb31eb7d";
  const input = { username: "tester" };
  const sample = {
    id: "c3d4", platform: "instagram", observed_at: "2026-11-05T11:00:00Z",
    profile: { id: "1234567890", username: "tester", url: "https://www.instagram.com/tester/",
      full_name: null, biography: null, avatar_url: null, follower_count: null, following_count: null,
      post_count: null, is_private: false, is_verified: false, bio_links: [] },
    posts: [], requested_posts: 12, returned_posts: 0, has_more_posts: null, partial: true,
    failed_posts: [], sample_failure: null, truncation: ["page_failure"], warnings: [],
    timings: { queue_ms: 2, upstream_ms: 6100, total_ms: 6105 }, scan_id,
  };
  let body: object;
  let status = 200;
  t.mock.method(globalThis, "fetch", async () => Response.json(body, { status }));
  for (const pending_posts of [undefined, null, 0, 2]) {
    body = { ...sample, pending_posts };
    const sdk = await pi.executeSocialProfilePosts(input, { env });
    assert.ok(sdk.details.response, sdk.text);
    const result = await tool.run(input, signal);
    assert.equal(result.next, pending_posts === 0 ? undefined : scan_id);
    assert.match(result.note!, /Partial/);
  }
  for (const [httpStatus, code] of [[200, ""], [404, "social_profile_not_found"], [429, "social_rate_limited"]] as const) {
    status = httpStatus;
    body = code ? { error: { code } } : {};
    const error = await pi.executeSocialProfilePosts(input, { env });
    assert.equal(error.isError, true);
    assert.deepEqual(await tool.run(input, signal), { rows: [], note: error.text });
  }
});

test("Reddit research rows keep SDK citations, community context and incomplete coverage", async t => {
  const env = { DISCOVERY_BASE_URL: "https://discovery.test" };
  const reddit = researchTools(providerConfig(env)).find(t => t.name === "reddit")!;
  const input = { action: "subreddit", subreddit: "coffee" } as const;
  const signal = AbortSignal.timeout(3000);
  const community = "https://www.reddit.com/r/coffee/";
  const evidence = community + "comments/abc";
  t.mock.method(globalThis, "fetch", async () => Response.json({
    schema_version: "reddit.v1", source: "web_index", index_partial: true,
    comments_truncated: true, next_cursor: "more", subreddit: { name: "Coffee", url: community },
    posts: [null, { title: "Coffee", url: "https://example.org", evidence_url: evidence }],
  }));
  const preview = (await pi.researchReddit(input, signal, { env })).content[0].text;
  const result = await reddit.run(input, signal);
  assert.deepEqual(result.rows.map(row => row.url), [community, evidence]);
  assert.ok(result.rows.every(row => preview.includes(row.url)));
  assert.match(result.note!, /coverage is incomplete/);
  assert.match(result.note!, /bounded comment sample/);
  assert.equal(result.next, "more");
});

test("web answers keep safe retry advice and propagate aborts in both Eve paths", async t => {
  const { melonResearchTools } = await import("../src/research-web");
  const env = { DISCOVERY_BASE_URL: "https://discovery.test" };
  const config = providerConfig(env);
  const web = researchTools(config).find(t => t.name === "web_answer")!;
  const direct = melonResearchTools(["web"], config).web_answer as unknown as {
    execute: (input: object, ctx: object) => Promise<unknown>;
  };
  const input = { query: "coffee" };
  const run = (signal: AbortSignal) => direct.execute(input, { session: { id: "fixture" }, abortSignal: signal });
  t.mock.method(globalThis, "fetch", async () => Response.json({
    error: { code: "web_answer_queue_full", message: "private diagnostic" },
  }, { status: 429, headers: { "Retry-After": "9" } }));
  const { text } = await pi.executeWebAnswer(input, { env }).catch(error => {
    assert.ok(error instanceof pi.WebAnswerClientError);
    return pi.webAnswerFailure(error);
  });
  assert.match(text, /Retry after 9 s/);
  assert.doesNotMatch(text, /private diagnostic/);
  const signal = AbortSignal.timeout(3000);
  assert.deepEqual(await web.run(input, signal), { rows: [], note: text });
  await assert.rejects(run(signal), { name: "WebAnswerClientError", message: text });
  await assert.rejects(run(AbortSignal.abort()), { name: "AbortError" });
  await assert.rejects(web.run(input, AbortSignal.abort()), { name: "AbortError" });
});
