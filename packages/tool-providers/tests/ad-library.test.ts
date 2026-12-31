import { observeAdCalls } from "../src/ad-library/observations";
import assert from "node:assert/strict";
import { test } from "node:test";
import { AdDiscoveryError, collectActiveAds, withMetaAdsLookup } from "../src/ad-library/index";
import { providerConfig } from "../src/config";

const melon = providerConfig({ DISCOVERY_BASE_URL: "https://discovery.test" });
const melonPage = {
  id: "receipt-1",
  provider: "meta_ad_library",
  mode: "page",
  query: "123",
  country: "US",
  active_only: true,
  ads: [],
  pages: [],
  failed_pages: [],
  truncation: [],
  partial: false,
  truncated: false,
  resolved_page: {
    page_id: "123",
    page_name: "Shop",
    votes: 2,
    total: 2,
    pages_inspected: 1,
    sample_truncated: false,
  },
  timings: { total_ms: 3, upstream_ms: 1, queue_ms: 0 },
  complete: false,
};

test("Melon exposes the publisher's schema, a domain-to-page restart, and round-trippable cursor pages", async () => {
  const { adLibrarySearchDefinition } = await import("@melonlabs/melon-data");
  const inputs: Record<string, unknown>[] = [];
  const pages = [
    melonPage,
    { ...melonPage, id: "receipt-2", next_cursor: "second" },
    { ...melonPage, id: "receipt-3", complete: true },
  ];
  const { discovery } = await withMetaAdsLookup(
    "shop.example",
    async ([tool]) => {
      assert.equal(tool.name, adLibrarySearchDefinition.name);
      assert.equal(tool.description, adLibrarySearchDefinition.description);
      assert.deepEqual(
        tool.inputSchema,
        JSON.parse(JSON.stringify(adLibrarySearchDefinition.parameters)),
      );
      const first = await tool.execute({
        platform: "meta",
        domain: "other.example",
        country: "GB",
        max_ads: 10,
      });
      assert.ok(
        first && typeof first === "object" && "resolved_page_request" in first,
      );
      assert.ok(!("next_request" in first));
      const restart = first.resolved_page_request as Record<string, unknown>;
      assert.equal(restart.page_id, "123");
      assert.ok(!("domain" in restart));
      const next = await tool.execute(restart);
      assert.ok(next && typeof next === "object" && "next_request" in next);
      const final = await tool.execute(
        next.next_request as Record<string, unknown>,
      );
      assert.ok(
        final && typeof final === "object" && !("next_request" in final),
      );
      return null;
    },
    {},
    melon,
    async (url, init) => {
      assert.equal(String(url), "https://discovery.test/v1/ad-library/meta/search");
      inputs.push(JSON.parse(String(init?.body)));
      return Response.json(pages[inputs.length - 1]);
    },
  );
  assert.equal(inputs.length, 3);
  assert.equal(inputs[0].domain, "other.example");
  assert.equal(inputs[2].cursor, "second");
  assert.equal(discovery.coverage.complete, true);
  assert.deepEqual(
    discovery.pages?.map((p) => p.receiptId),
    ["receipt-1", "receipt-2", "receipt-3"],
  );
});

test("Melon exposes native ambiguity evidence for model recovery", async () => {
  const candidate = { page_id: "123", page_name: "Shop", ads: 2, votes: 2 };
  const { assessment } = await withMetaAdsLookup(
    "shop.example",
    ([tool]) => tool.execute({ platform: "meta", domain: "shop.example" }),
    {},
    melon,
    async () =>
      Response.json(
        {
          error: {
            code: "ad_library_page_ambiguous",
            candidates: [candidate],
            retry_with: { page_id: "123" },
          },
        },
        { status: 409 },
      ),
  );
  assert.ok(
    assessment && typeof assessment === "object" && "error" in assessment,
  );
  const error = assessment.error as {
    code: string;
    details: { candidates: unknown; retry_with: unknown };
  };
  assert.equal(error.code, "ambiguous");
  assert.deepEqual(error.details.candidates, [candidate]);
  assert.deepEqual(error.details.retry_with, { page_id: "123" });
});

function lookupWith(execute: (input: Record<string, unknown>) => Promise<unknown>): typeof withMetaAdsLookup {
  return (domain, run) => observeAdCalls("melon-data", domain, [
    { name: "ad_library", description: "", inputSchema: {}, execute },
  ], run);
}
const inventoryPage = (complete: boolean) => ({ provider: "meta_ad_library", complete, partial: false,
  truncated: false, truncation: [], ads: [{ archive_id: "101", page_name: "Shop", active: true,
    landing_url: "https://shop.example/item" }] });

test("temporary inventory failures retry the same cursor and retain prior pages on exhaustion", async () => {
  for (const recover of [true, false]) {
    let calls = 0;
    const waits: number[] = [];
    const result = await collectActiveAds("shop.example", async () => {}, lookupWith(async input => {
      assert.equal(input.country, "DE");
      if (++calls === 1) return { response: inventoryPage(false), next_request: { ...input, cursor: "second" } };
      assert.equal(input.cursor, "second");
      if (recover && calls === 3) return { response: inventoryPage(true) };
      throw new AdDiscoveryError("rate_limited", "busy", "melon-data", { retry_after_ms: 1500 });
    }), { country: "DE", wait: async ms => { waits.push(ms); } });
    assert.deepEqual(waits, recover ? [1500] : [1500, 2000]);
    assert.equal(result.coverage.complete, recover);
    assert.equal(result.coverage.partial, !recover);
    assert.equal(result.destinations.length, 1);
    assert.equal(result.coverage.reasons.includes("busy"), !recover);
  }
});

test("inventory stops before switching markets on a conflicting cursor", async () => {
  let calls = 0;
  const result = await collectActiveAds("shop.example", async () => {}, lookupWith(async input => {
    calls++;
    assert.equal(input.country, "US");
    return { response: inventoryPage(false), next_request: { ...input, country: "DE", cursor: "second" } };
  }));
  assert.equal(calls, 1);
  assert.equal(result.coverage.partial, true);
  assert.match(result.coverage.reasons.join(" "), /different ad country/);
});

test("provider cooldowns, cancellation and credential errors stop further requests", async () => {
  for (const details of [{ retry_after_ms: 60000 }, { retry_same_cursor: false }] as Record<string, number | boolean>[]) {
    const result = await collectActiveAds("shop.example", async () => {}, lookupWith(async () => {
      throw new AdDiscoveryError("rate_limited", "busy", "melon-data", details);
    }), { wait: async () => assert.fail() });
    assert.equal(result.coverage.partial, true);
  }
  await assert.rejects(collectActiveAds("shop.example", async () => {}, lookupWith(async () => {
    throw new AdDiscoveryError("authentication", "credentials");
  })), /credentials/);
  let count = 0;
  await assert.rejects(collectActiveAds("shop.example", async (_, status) => {
    if (status === "retrying") throw new Error("cancelled");
  }, lookupWith(async () => { count++; throw new AdDiscoveryError("provider_unavailable", "busy"); }),
  { wait: async () => {} }), /cancelled/);
  assert.equal(count, 1);
});

test("a resolved ambiguity continues only with a provider candidate", async () => {
  const lookup = lookupWith(async input => {
    assert.equal(input.country, "GB");
    if (input.domain) throw new AdDiscoveryError("ambiguous", "uncertain", "melon-data",
      { candidates: [{ page_id: "123", page_name: "Shop" }] });
    assert.equal(input.page_id, "123");
    return { response: inventoryPage(true) };
  });
  const result = await collectActiveAds("shop.example", async () => {}, lookup, { country: "GB", resolveAdvertiser: async () => "123" });
  assert.equal(result.coverage.complete, true);
  await assert.rejects(collectActiveAds("shop.example", async () => {}, lookup,
    { country: "GB", resolveAdvertiser: async () => "456" }), /uncertain/);
});

test("Eve uses the shared ad formatter and preserves full pages for programs", async t => {
  const { melonAdLibraryTool } = await import("../src/providers/melon-data/ad-library");
  const { formatAdSearch } = await import("@melonlabs/melon-data");
  const tool = melonAdLibraryTool(melon).ad_library as unknown as {
    execute: (input: object, ctx: object) => Promise<Parameters<typeof formatAdSearch>[0]>;
    toModelOutput: (raw: unknown) => Promise<{ type: string; value: string }>;
  };
  let requests = 0;
  t.mock.method(globalThis, "fetch", async () => {
    requests++;
    return Response.json(melonPage);
  });
  const ctx = { abortSignal: AbortSignal.timeout(3000) };
  await assert.rejects(tool.execute({
    platform: "linkedin", keyword: "test", date_option: "custom-date-range",
    start_date: "2099-01-01", end_date: "2099-01-02",
  }, ctx), /before today \(UTC\)/);
  assert.equal(requests, 0);
  const raw = await tool.execute({ platform: "meta", domain: "shop.example" }, ctx);
  assert.equal(raw.resolved_page_request?.page_id, "123");
  assert.deepEqual(await tool.toModelOutput(raw), { type: "text", value: formatAdSearch(raw) });
  assert.ok("timings" in raw.response && raw.response.timings.total_ms === melonPage.timings.total_ms);
});

test("research keeps unknown activity and distinguishes restart from continuation", async t => {
  const { melonResearch } = await import("../src/providers/melon-data/research");
  const tool = melonResearch(melon).ads;
  const signal = AbortSignal.timeout(3000);
  const ad = { archive_id: "1", page_id: "123", page_name: "Shop", landing_url: "https://shop.example/" };
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ ...melonPage, ads: [ad], next_cursor: "old" }));
  const domain = await tool.run({ platform: "meta", domain: "shop.example" }, signal);
  assert.match(domain.rows[0].excerpt, /Status unknown/);
  assert.match(domain.note!, /Partial coverage.*page_id.*123/);
  assert.equal(domain.next, undefined);
  const repeated = await tool.run({ platform: "meta", page_id: "123", cursor: "old" }, signal);
  assert.equal(repeated.next, undefined);
  assert.match(repeated.note!, /Stop this sweep/);
});

test("Eve direct and research calls retain the same advertiser recovery guidance", async t => {
  const { melonResearch } = await import("../src/providers/melon-data/research");
  const { melonAdLibraryTool } = await import("../src/providers/melon-data/ad-library");
  const { searchAds, AdLibraryClientError, adSearchFailure } = await import("@melonlabs/melon-data");
  const input = { platform: "meta", domain: "shop.example" } as const;
  const signal = AbortSignal.timeout(3000);
  t.mock.method(globalThis, "fetch", async () => Response.json({
    error: { code: "ad_library_page_ambiguous",
      candidates: [{ page_id: "123", page_name: "Shop", ads: 2, votes: 2 }],
      retry_with: { page_id: "123" } },
  }, { status: 409 }));
  const failure = await searchAds(input, { env: { DISCOVERY_BASE_URL: melon.discoveryUrl } })
    .catch(error => { assert.ok(error instanceof AdLibraryClientError); return adSearchFailure(input, error); });
  assert.ok("text" in failure);
  assert.match(failure.text, /page_id=123/);
  const tool = melonAdLibraryTool(melon).ad_library as unknown as {
    execute: (input: object, ctx: object) => Promise<unknown>;
  };
  await assert.rejects(tool.execute(input, { abortSignal: signal }), { name: "AdLibraryClientError", message: failure.text });
  const result = await melonResearch(melon).ads.run(input, signal);
  assert.equal(result.note, failure.text);
  await assert.rejects(melonResearch(melon).ads.run(input, AbortSignal.abort()), { name: "AbortError" });
});
