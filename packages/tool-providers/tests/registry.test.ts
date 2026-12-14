import { strict as assert } from "node:assert";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { providerConfig } from "../src/config";
import { providerTools } from "../src";

const melon = providerConfig({ DISCOVERY_BASE_URL: "https://discovery.test" });
test("model registry keeps Monid credentials private and selects one provider", () => {
  assert.equal(providerTools(providerConfig({})), null);
  assert.deepEqual(Object.keys(providerTools(melon)!), [
    "ad_library",
    "web_answer",
  ]);
  const tools = providerTools(
    providerConfig({
      TOOL_PROVIDER: "monid",
      MONID_API_KEY: "fixture-key",
      DISCOVERY_BASE_URL: "https://discovery.test",
    }),
  )!;
  assert.ok(tools.monid_search && tools.search_facebook_ads);
  assert.ok(!tools.web_answer && !tools.ad_library);
  assert.doesNotMatch(JSON.stringify(tools), /fixture-key/);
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
