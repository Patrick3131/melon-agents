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
import { monidObservation } from "../src/providers/monid/web";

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
    providerConfig({ MELON_CRAWL_URL: "https://crawler.example" }),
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
      ...providerConfig({ MELON_CRAWL_URL: "https://crawler.example" }),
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
      browserVerification(providerConfig({ WEB_TOOLS_PROVIDER: "monid" })),
      undefined,
    );
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});

test("cache hits, absent destination status and untrusted screenshot URLs cannot supply fresh Monid proof", async (t) => {
  t.mock.method(globalThis, "fetch", () =>
    assert.fail("unexpected artifact request"),
  );
  const page = await monidObservation(
    source,
    {

        screenshot: "https://example.net/private.png",
        metadata: { sourceURL: source, cacheState: "hit" },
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
  },{...providerConfig({MELON_CRAWL_URL:"https://crawler.example"}),crawlRoot:root});
});
