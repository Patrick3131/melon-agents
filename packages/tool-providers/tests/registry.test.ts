import { strict as assert } from "node:assert";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { providerConfig } from "../src/config";
import { providerConnections, providerTools } from "../src";

const melon = providerConfig({ DISCOVERY_BASE_URL: "https://discovery.test" });
const adyntel = providerConfig({
  AD_LIBRARY_PROVIDER: "adyntel",
  ADYNTEL_API_KEY: "fixture-key",
  ADYNTEL_EMAIL: "operator@example.test",
});

test("model registries select independent families and leave remote credentials outside static metadata", () => {
  assert.equal(providerTools(providerConfig({})), null);
  assert.deepEqual(Object.keys(providerTools(melon)!), [
    "ad_library",
    "web_answer",
  ]);
  const remote = providerConnections({
    ...adyntel,
    webProvider: "firecrawl",
    firecrawlKey: "other-fixture-key",
  });
  assert.deepEqual(Object.keys(remote!), ["adyntel", "firecrawl"]);
  assert.doesNotMatch(JSON.stringify(remote), /fixture-key|operator@example/);
  assert.deepEqual(
    Object.keys(
      providerTools({
        ...melon,
        webProvider: "firecrawl",
        firecrawlKey: "something",
      })!,
    ),
    ["ad_library"],
  );
  assert.deepEqual(
    Object.keys(
      providerTools({
        ...adyntel,
        crawlUrl: "https://crawl.test",
        searxngUrl: "https://search.test",
      })!,
    ),
    ["web_search_searxng", "crawl", "crawl_read"],
  );
});

test("saved-page reads reject paths outside the session before invoking the SDK", async () => {
  const crawlRoot = await mkdtemp(join(tmpdir(), "melon-tool-test-"));
  try {
    const tools = providerTools({
      ...melon,
      crawlRoot,
      crawlUrl: "https://crawl.test",
    });
    const read = tools!.crawl_read as unknown as {
      execute(input: object, ctx: object): Promise<unknown>;
    };
    await assert.rejects(
      read.execute({ path: import.meta.filename }, { session: { id: "s" } }),
    );
  } finally {
    await rm(crawlRoot, { recursive: true, force: true });
  }
});
