import { test } from "node:test";
import assert from "node:assert/strict";
import { providerConfig } from "../src/config";
import { researchTools } from "../src/research";
import { discovery } from "../src/discovery";
import { collectActiveAds, withMetaAdsLookup } from "../src/ad-library";
import { browserVerification } from "../src/web";
import { monid } from "../src/providers/monid/client";

const config = providerConfig({
  TOOL_PROVIDER: "monid",
  MONID_API_KEY: "fixture",
  DISCOVERY_BASE_URL: "https://unused.test",
  WEB_TOOLS_PROVIDER: "melon-data",
});
const tools = researchTools(config);
const signal = () => AbortSignal.timeout(6000);
const completed = (output: unknown, httpStatus = 200) =>
  Response.json({
    status: "COMPLETED",
    providerResponse: { httpStatus },
    output,
  });

test("one provider switch covers all five groups including identity lookup", async (t) => {
  assert.deepEqual(
    new Set(tools.map((t) => t.group)),
    new Set(["web", "youtube", "social", "reddit", "ads"]),
  );
  assert.doesNotMatch(JSON.stringify(tools), /fixture|amazon|searxng/);
  const requests = t.mock.method(
    globalThis,
    "fetch",
    async (url: string, opts: RequestInit) => {
      assert.equal(
        new Headers(opts.headers).get("authorization"),
        "Bearer fixture",
      );
      const { provider, endpoint, input } = JSON.parse(String(opts.body));
      if (url.endsWith("/inspect"))
        return Response.json({
          inputSchema: { properties: { query: {}, limit: {}, channelId: {} } },
        });
      assert.equal(url, "https://api.monid.ai/v1/run");
      if (provider === "exa") {
        assert.equal(endpoint, "/search");
        return completed({
          results: [
            {
              title: "Site",
              text: "Public",
              url: "https://example.org",
              internal: "hidden",
            },
          ],
        });
      }
      assert.equal(provider, "sft");
      if (endpoint === "/free/youtube/channel")
        return completed({ name: "Example", handle: "@example" });
      assert.equal(endpoint, "/free/youtube/search");
      assert.deepEqual(input, { query: "Example", limit: 6 });
      return completed({
        videos: [
          { title: "Video", channelId: "UC123", videoId: "12345678901" },
        ],
      });
    },
  );
  const api = discovery(signal(), config);
  assert.match((await api.web("Example")).answer, /Public https/);
  const videos = await api.videos("Example", "US");
  assert.equal(videos.results[0].channel_id, "UC123");
  assert.equal(
    (await api.channel("https://www.youtube.com/channel/UC123")).channel.handle,
    "@example",
  );
  const web = tools.find((t) => t.group === "web")!;
  await assert.rejects(
    web.run({ query: "brand", endpoint: "/other" }, signal()),
  );
  assert.equal(requests.mock.callCount(), 5);
});

test("async Meta runs poll by ID and keep only attributable in-domain active destinations", async () => {
  let calls = 0;
  const request: typeof fetch = async (url, opts) => {
    calls++;
    if (calls === 1) {
      const body = JSON.parse(String(opts?.body));
      assert.equal(body.input.count, 10);
      assert.equal(new URL(body.input.urls[0].url).searchParams.get("country"), "CA");
      assert.equal(
        new URL(body.input.urls[0].url).searchParams.get("q"),
        "shop.example",
      );
      return Response.json({ runId: "A01", status: "READY" }, { status: 202 });
    }
    assert.equal(String(url), "https://api.monid.ai/v1/runs/A01");
    assert.equal(opts?.method, "GET");
    const snapshot = {
      page_name: "Example",
      link_url: "https://other.example",
      cards: [{ link_url: "https://shop.example/item", title: "Sale" }],
    };
    return completed([
      { ad_archive_id: "1", is_active: true, snapshot },
      { ad_archive_id: "2", is_active: false, snapshot },
    ]);
  };
  const discovery = await collectActiveAds(
    "shop.example",
    async () => {},
    (domain, run) => withMetaAdsLookup(domain, run, { signal: signal() }, config, request),
    { country: "CA" },
  );
  assert.equal(calls, 2);
  assert.equal(discovery.coverage.partial, true);
  assert.deepEqual(
    discovery.destinations.map((d) => d.url),
    ["https://shop.example/item"],
  );
});
test("no fallback, raw errors or repeated charges for unavailable Monid calls", async () => {
  let calls = 0;
  const request = async () => {
    calls++;
    return completed({ private: "secret" }, 429);
  };
  await assert.rejects(
    monid(config, signal(), request).run("exa", "/search", {}),
    /no successful result/,
  );
  await assert.rejects(
    monid({ ...config, monidKey: undefined }, signal(), request).run(
      "exa",
      "/search",
      {},
    ),
    /MONID_API_KEY/,
  );
  await assert.rejects(
    monid(config, AbortSignal.abort(), request).run("exa", "/search", {}),
  );
  assert.equal(calls, 1);
});
test("Monid page acquisition requests fresh content and preserves first-party status", async (t) => {
  const url = "https://93.184.216.34/shop";
  t.mock.method(
    globalThis,
    "fetch",
    async (path: string, opts: RequestInit) => {
      assert.equal(path, "https://api.monid.ai/v1/run");
      const { endpoint, provider, input } = JSON.parse(String(opts.body));
      assert.equal(provider, "firecrawl");
      assert.equal(endpoint, "/scrape");
      assert.equal(input.maxAge, 0);
      return completed({
        data: {
          markdown: "Product",
          metadata: { url, sourceURL: url, statusCode: 200 },
        },
      });
    },
  );
  const capture = browserVerification(config)!;
  await assert.rejects(capture("http://127.0.0.1"));
  const page = await capture(url);
  assert.equal(page.provider, "monid");
  assert.equal(page.fresh, true);
  assert.equal(page.statusCode, 200);
});

test("social tools bind only inspected fields and preserve public citations", async (t) => {
  const fixtures = [
    [
      "reddit",
      { query: "reviews" },
      "/free/reddit/search",
      "query",
      {
        posts: [
          {
            title: "Reviews",
            permalink: "/r/example/comments/test",
            selftext: "Review",
          },
        ],
      },
      "https://www.reddit.com/r/example/comments/test",
      "Review",
    ],
    [
      "social_profile",
      { platform: "instagram", username: "brand" },
      "/free/instagram/profile",
      "username",
      { profile: { name: "Brand", bio: "Official" } },
      "https://www.instagram.com/brand/",
      "Official",
    ],
    [
      "social_profile_posts",
      { platform: "tiktok", username: "brand" },
      "/free/tiktok/videos",
      "handle",
      {
        videos: [
          {
            caption: "Launch",
            videoUrl: "https://www.tiktok.com/@brand/video/123",
          },
        ],
      },
      "https://www.tiktok.com/@brand/video/123",
      "Launch",
    ],
    [
      "youtube_transcript",
      { video_id: "abcdefghijk" },
      "/free/youtube/transcript",
      "videoId",
      { segments: [{ text: "Hello".repeat(900) }, { text: "world" }] },
      "https://www.youtube.com/watch?v=abcdefghijk",
      "Hello".repeat(900) + " world",
    ],
  ] as const;
  let index = 0;
  t.mock.method(
    globalThis,
    "fetch",
    async (path: string, opts: RequestInit) => {
      const [, args, endpoint, key, result] = fixtures[index];
      const body = JSON.parse(String(opts.body));
      assert.equal(body.provider, "sft");
      assert.equal(body.endpoint, endpoint);
      if (path.endsWith("/inspect"))
        return Response.json({
          inputSchema: { properties: { [key]: { type: "string" } } },
        });
      assert.deepEqual(body.input, {
        [key]:
          "username" in args
            ? args.username
            : "query" in args
              ? args.query
              : args.video_id,
      });
      index++;
      return completed(result);
    },
  );
  for (const [name, args, , , , url, excerpt] of fixtures) {
    const result = await tools
      .find((t) => t.name === name)!
      .run(args, signal());
    assert.equal(result.rows[0].url, url);
    assert.equal(result.rows[0].excerpt, excerpt);
  }
});

test("rate-limited polling retries only the GET, never the paid run", async () => {
  const methods: string[] = [];
  const client = monid(config, undefined, async (_, options) => {
    methods.push(String(options?.method));
    if (methods.length === 1) return Response.json({runId:"x"}, {status:202});
    if (methods.length === 2) return new Response(null, {status:429, headers:{"Retry-After":"1"}});
    return completed({ok:true});
  });
  assert.deepEqual(await client.run("anyapi", "/test", {}), {ok:true});
  assert.deepEqual(methods, ["POST","GET","GET"]);
});
