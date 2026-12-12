import { strict as assert } from "node:assert";
import { test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { providerConfig } from "../src/config";
import {
  browserVerification,
  observedFinalUrl,
  withWebTools,
} from "../src/web";
import { firecrawlObservation } from "../src/providers/firecrawl/web";

const source = "https://93.184.216.34/ad?variant=42";
const final = "https://93.184.216.34/products/final?variant=42";
const png =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";

// A literal public IP makes destination validation independent of external DNS.
test("Melon browser evidence uses the SDK's saved-page reader and the image from the same fresh observation", async (t) => {
  const requests: boolean[] = [];
  const longBody =
    "Shop our collection.\n".repeat(1800) + "Offer valid with code LAST25";
  t.mock.method(
    globalThis,
    "fetch",
    async (target: string | URL | Request, init?: RequestInit) => {
      const request = new Request(target, init);
      assert.equal(new URL(request.url).pathname, "/crawl");
      const { urls, crawler_config } = await request.json();
      assert.deepEqual(urls, [source]);
      const options = crawler_config.params;
      assert.equal(options.cache_mode.params, "bypass");
      requests.push(!!options.screenshot);
      return Response.json({
        success: true,
        results: [
          {
            url: source,
            redirected_url: final,
            success: true,
            status_code: 404,
            cache_status: "miss",
            metadata: { title: "Missing collection" },
            markdown: longBody,
            ...(options.screenshot && { screenshot: png }),
          },
        ],
      });
    },
  );
  const inspect = browserVerification(
    providerConfig({ CRAWL4AI_BASE_URL: "https://crawler.example" }),
  )!;
  const first = await inspect(source);
  const second = await inspect(source, { screenshot: true });
  assert.deepEqual(requests, [false, true]);
  assert.equal(first.screenshot, undefined);
  assert.equal(first.text.includes("Offer valid with code LAST25"), true);
  assert.equal(second.screenshot, png);
  assert.equal(second.finalUrl, final);
  assert.equal(second.statusCode, 404);
  assert.equal(second.fresh, true);
  assert.equal(second.navigationSucceeded, true);
});

test("the model can use the configured SDK tools in its own artifact scope", async () => {
  const root = await mkdtemp(join(tmpdir(), "melon-native-web-"));
  try {
    const config = {
      ...providerConfig({ CRAWL4AI_BASE_URL: "https://crawler.example" }),
      crawlRoot: root,
    };
    await withWebTools(
      "one run",
      async (tools) => {
        assert.deepEqual(
          tools.map((tool) => tool.name),
          ["crawl", "crawl_read", "inspect_page"],
        );
        await assert.rejects(
          tools[1].execute({ path: import.meta.filename }),
          /saved path|this session|ENOENT/,
        );
        await assert.rejects(
          tools[0].execute({ urls: ["http://127.0.0.1"] }),
          /public/,
        );
      },
      config,
    );
    assert.equal(
      browserVerification(providerConfig({ WEB_TOOLS_PROVIDER: "firecrawl" })),
      undefined,
    );
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});

test("Firecrawl supplies first-party metadata and same-call image bytes through its native MCP tool", async (t) => {
  const methods: string[] = [];
  t.mock.method(
    globalThis,
    "fetch",
    async (target: string | URL | Request, init?: RequestInit) => {
      const request = new Request(target, init);
      assert.equal(
        request.headers.get("authorization"),
        "Bearer fake-firecrawl-key",
      );
      assert.equal(request.url, "https://mcp.firecrawl.dev/v2/mcp");
      if (request.method === "DELETE")
        return new Response(null, { status: 204 });
      const message = await request.json();
      if (message.id === undefined) return new Response(null, { status: 202 });
      methods.push(message.method);
      let result: unknown;
      if (message.method === "initialize") {
        result = {
          protocolVersion: "2025-11-25",
          capabilities: { tools: {} },
          serverInfo: { name: "firecrawl", version: "1" },
        };
      } else if (message.method === "tools/list") {
        result = {
          tools: [
            {
              name: "firecrawl_scrape",
              description: "The vendor's scrape tool.",
              inputSchema: {
                type: "object",
                properties: {
                  url: { type: "string" },
                  maxAge: { type: "number" },
                },
              },
            },
          ],
        };
      } else {
        assert.equal(message.method, "tools/call");
        assert.equal(message.params.name, "firecrawl_scrape");
        assert.deepEqual(message.params.arguments, {
          url: source,
          formats: ["markdown", "screenshot"],
          maxAge: 0,
          onlyMainContent: false,
        });
        result = {
          content: [{ type: "image", mimeType: "image/png", data: png }],
          structuredContent: {
            markdown: "Page removed",
            metadata: {
              sourceURL: source,
              url: final,
              statusCode: 410,
              title: "Page removed",
            },
          },
        };
      }
      return Response.json({ jsonrpc: "2.0", id: message.id, result });
    },
  );
  const config = providerConfig({
    WEB_TOOLS_PROVIDER: "firecrawl",
    FIRECRAWL_API_KEY: "fake-firecrawl-key",
  });
  const inspect = browserVerification(config)!;
  const observed = await inspect(source, { screenshot: true });
  assert.deepEqual(methods, ["initialize", "tools/list", "tools/call"]);
  assert.deepEqual(observed, {
    provider: "firecrawl",
    statusCode: 410,
    finalUrl: final,
    title: "Page removed",
    text: "Page removed",
    navigationSucceeded: true,
    fresh: true,
    screenshot: png,
  });
  await withWebTools(
    "run",
    async (tools) => {
      assert.equal(tools[0].description, "The vendor's scrape tool.");
      assert.deepEqual(tools[0].inputSchema.properties, {
        url: { type: "string" },
        maxAge: { type: "number" },
      });
      const capture = tools.find((tool) => tool.name === "inspect_page");
      assert.ok(capture);
      assert.deepEqual(await capture.execute({ url: source, screenshot: true }), observed);
    },
    config,
  );
  assert.deepEqual(methods.slice(3), ["initialize", "tools/list", "tools/call"]);
});

test("cache hits, absent destination status and untrusted screenshot URLs cannot supply fresh Firecrawl proof", async (t) => {
  t.mock.method(globalThis, "fetch", () =>
    assert.fail("unexpected artifact request"),
  );
  const page = await firecrawlObservation(
    source,
    {
      content: [],
      structuredContent: {
        screenshot: "https://example.net/private.png",
        metadata: { sourceURL: source, cacheState: "hit" },
      },
    },
    true,
    new AbortController().signal,
  );
  assert.equal(page.fresh, false);
  assert.equal(page.statusCode, null);
  assert.equal(page.finalUrl, null);
  assert.equal(page.navigationSucceeded, false);
  assert.equal(page.screenshot, undefined);
});

test("native landing receipts match the original destination even in multi-page calls", () => {
  const related = "https://93.184.216.34/terms";
  const result = {
    text: related,
    evidence: {
      pages: [
        { url: related, finalUrl: related },
        { url: source, finalUrl: final },
      ],
    },
  };
  assert.equal(
    observedFinalUrl("crawl", { urls: [related, source] }, result, source),
    final,
  );
  assert.equal(
    observedFinalUrl("crawl", { urls: [related] }, result, source),
    null,
  );
  assert.equal(
    observedFinalUrl(
      "firecrawl_scrape",
      { url: source },
      { metadata: { url: final, sourceURL: source } },
      source,
    ),
    final,
  );
  assert.equal(
    observedFinalUrl(
      "firecrawl_scrape",
      { url: source },
      { metadata: { sourceURL: related, url: final } },
      source,
    ),
    null,
  );
  assert.equal(
    observedFinalUrl(
      "inspect_page",
      { url: related },
      { finalUrl: final },
      source,
    ),
    null,
  );
  assert.equal(
    observedFinalUrl("crawl_read", { url: source }, { text: final }, source),
    null,
  );
});

test("saved crawl paths stay opaque and confined to a single target", async (t) => {
  const root = await mkdtemp(join(tmpdir(),"evidence-test-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  t.mock.method(globalThis,"fetch",async()=>Response.json({success:true,results:[{
    url:source,redirected_url:final,success:true,status_code:200,cache_status:"miss",
    metadata:{title:"Example"},markdown:"Product details and conditions. ".repeat(100),
  }]}));
  await withWebTools("example",async (_tools,forTarget)=>{
    const [crawl,read]=forTarget!("first");
    const result=await crawl.execute({urls:[source],returnMode:"files"});
    const text=JSON.stringify(result);
    assert.ok(!text.includes(root));
    const refs=new Set(text.match(/saved-[0-9a-f-]{36}/g));
    assert.ok(refs.size>0);
    let readBack=false;
    for(const path of refs) {
      await assert.rejects(forTarget!("other")[1].execute({path}),/this session/);
      const view=await read.execute({path,mode:"window",limit:2}).catch(()=>undefined);
      if (JSON.stringify(view)?.includes("Product details")) {readBack=true;break;}
    }
    assert.ok(readBack);
  },{...providerConfig({CRAWL4AI_BASE_URL:"https://crawler.example"}),crawlRoot:root});
});
