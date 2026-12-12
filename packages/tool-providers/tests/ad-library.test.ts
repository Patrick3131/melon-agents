import { observeAdCalls } from "../src/ad-library/observations";
import assert from "node:assert/strict";
import { test } from "node:test";
import { AdDiscoveryError, collectActiveAds, withMetaAdsLookup } from "../src/ad-library/index";
import { providerConfig } from "../src/config";

// Model the wire protocol on Adyntel's legacy SSE transport. The SDK performs
// its real initialize/list/call handshake and closes the stream after the lookup.
function mcpServer(
  result: Record<string, unknown> | Record<string, unknown>[],
  tool = "search_facebook_ads",
  required: string[] = [],
) {
  const encoder = new TextEncoder();
  const methods: string[] = [];
  let stream: ReadableStreamDefaultController<Uint8Array>;
  const calls: Record<string, unknown>[] = [];
  let closed = false;
  const fetch: typeof globalThis.fetch = async (target, init) => {
    const url = new URL(String(target));
    assert.equal(url.origin, "https://mcp.adyntel.com");
    assert.equal(
      new Headers(init?.headers).get("X-Adyntel-Api-Key"),
      "server-fixture",
    );
    if (url.pathname === "/sse")
      return new Response(
        new ReadableStream({
          start(controller) {
            stream = controller;
            stream.enqueue(
              encoder.encode("event: endpoint\ndata: /message\n\n"),
            );
          },
          cancel() {
            closed = true;
          },
        }),
        { headers: { "content-type": "text/event-stream" } },
      );
    assert.equal(url.pathname, "/message");
    const message = JSON.parse(String(init?.body));
    methods.push(message.method);
    let output: unknown;
    switch (message.method) {
      case "initialize":
        output = {
          protocolVersion: "2024-11-05",
          capabilities: { tools: {} },
          serverInfo: { name: "Adyntel fixture", version: "1.0" },
        };
        break;
      case "notifications/initialized":
        return new Response(null, { status: 202 });
      case "tools/list":
        output = {
          tools: [
            {
              name: tool,
              description: "Find advertiser ads",
              inputSchema: {
                type: "object",
                required,
                properties: {
                  company_domain: { type: "string" },
                  country_code: { type: "string" },
                  continuation_token: { type: "string" },
                  email: { type: "string" },
                  api_key: { type: "string" },
                },
              },
            },
          ],
        };
        break;
      case "tools/call":
        assert.equal(message.params.name, "search_facebook_ads");
        calls.push(message.params.arguments);
        output = Array.isArray(result) ? result[calls.length - 1] : result;
        break;
      default:
        assert.fail(`Unexpected MCP method ${message.method}`);
    }
    stream.enqueue(
      encoder.encode(
        `event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", id: message.id, result: output })}\n\n`,
      ),
    );
    return new Response(null, { status: 202 });
  };
  return {
    fetch,
    methods,
    get closed() {
      return closed;
    },
    calls,
  };
}
const adyntel = providerConfig({
  AD_LIBRARY_PROVIDER: "adyntel",
  ADYNTEL_EMAIL: "ops@example.test",
  ADYNTEL_API_KEY: "server-fixture",
});
const variant = "https://shop.example/item?variant=42&utm_source=ad";
const adPage = {
  results: [
    [{ ad_archive_id: "inactive", is_active: false }],
    [
      {
        ad_archive_id: "77",
        is_active: true,
        page_name: "Shop",
        snapshot: {
          link_url: variant,
          body: { text: "Save 20% on your first order" },
          cards: [
            {
              link_url: null,
              body: "See https://shop.example/gift for details",
            },
            { link_url: variant, title: "Gift set" },
          ],
        },
      },
    ],
  ],
  continuation_token: "capped",
  is_result_complete: false,
};

const args = { company_domain: "shop.example", country_code: "US" };
const response = (value: unknown) => ({
  content: [{ type: "text", text: JSON.stringify(value) }],
});

for (const mode of ["text", "structured"] as const)
  test(`Adyntel's real MCP client reads provider ${mode} pages and preserves attributable creative copy`, async () => {
    const followup = { ...args, continuation_token: "capped" };
    const last = {
      ...adPage,
      results: [],
      is_result_complete: true,
      continuation_token: null,
    };
    const wire = mcpServer([
      mode === "structured"
        ? { content: [], structuredContent: adPage }
        : response(adPage),
      response(last),
    ]);
    const result = await withMetaAdsLookup(
      "shop.example",
      async ([tool]) => {
        assert.equal(tool.name, "search_facebook_ads");
        assert.equal(tool.description, "Find advertiser ads");
        assert.doesNotMatch(
          JSON.stringify(tool.inputSchema),
          /email|api_key|server-fixture/,
        );
        const first = await tool.execute({
          ...args,
          api_key: "not-a-real-key",
          email: "from-model",
        });
        assert.deepEqual(first, adPage);
        const next = await tool.execute(followup);
        assert.deepEqual(next, last);
        return "selected";
      },
      {},
      adyntel,
      wire.fetch,
    );
    assert.deepEqual(wire.calls, [args, followup]);
    assert.deepEqual(wire.methods, [
      "initialize",
      "notifications/initialized",
      "tools/list",
      "tools/call",
      "tools/call",
    ]);
    assert.equal(result.assessment, "selected");
    const { discovery: r } = result;
    assert.equal(r.pages?.length, 2);
    assert.deepEqual(r.pages?.[0].nextRequest, followup);
    assert.deepEqual(r.pages?.[0].input, args);
    assert.deepEqual(
      r.destinations.map((d) => [d.adId, d.cardIndex, d.url, d.active]),
      [
        ["77", null, variant, true],
        ["77", 1, variant, true],
      ],
    );
    assert.equal(
      r.destinations[1].creative?.ad.body,
      "Save 20% on your first order",
    );
    assert.equal(r.destinations[1].creative?.card?.headline, "Gift set");
    assert.equal(
      r.creatives?.find((a) => a.adId === "77")?.cards[0].body,
      "See https://shop.example/gift for details",
    );
    assert.equal(r.coverage.missingCardUrls, 1);
    assert.equal(r.coverage.complete, true);
    assert.equal(r.coverage.truncated, false);
    assert.deepEqual(r.coverage.reasons, []);
    assert.ok(wire.closed);
  });

test("Adyntel permits model-chosen retries, repeated cursors, and different native selectors", async () => {
  const followup = { facebook_page_id: "123", continuation_token: "same" };
  const partial = {
    results: [],
    is_result_complete: false,
    continuation_token: "same",
  };
  const wire = mcpServer([
    {
      isError: true,
      content: [{ type: "text", text: "429 rate limit (server-fixture)" }],
    },
    response(partial),
    response(partial),
  ]);
  const { discovery, assessment: failure } = await withMetaAdsLookup(
    "shop.example",
    async ([tool]) => {
      const failure = await tool.execute(followup);
      await tool.execute(followup);
      await tool.execute(followup);
      return failure;
    },
    {},
    adyntel,
    wire.fetch,
  );
  assert.deepEqual(wire.calls, [followup, followup, followup]);
  assert.match(JSON.stringify(failure), /rate_limited/);
  assert.doesNotMatch(JSON.stringify(failure), /server-fixture/);
  assert.deepEqual(
    discovery.pages?.map((p) => p.status),
    ["error", "ok", "ok"],
  );
  assert.equal(discovery.coverage.partial, false);
  assert.equal(discovery.coverage.complete, false);
  assert.equal(discovery.coverage.truncated, true);
  assert.ok(wire.closed);
});

test("Adyntel summary-only output remains visible to the model and marks structured evidence as incomplete", async () => {
  const summary = `One advertiser. Landing domain ${variant}.`;
  const wire = mcpServer({ content: [{ type: "text", text: summary }] });
  const { assessment, discovery } = await withMetaAdsLookup(
    "shop.example",
    ([tool]) => tool.execute(args),
    {},
    adyntel,
    wire.fetch,
  );
  assert.equal(assessment, summary);
  assert.equal(discovery.coverage.partial, true);
  assert.equal(discovery.coverage.complete, false);
  assert.equal(discovery.destinations.length, 0);
  assert.match(discovery.coverage.reasons[0], /structured/);
  assert.ok(wire.closed);
});

test("Missing credentials and advertiser resolution errors are distinct", async () => {
  await assert.rejects(
    withMetaAdsLookup(
      "shop.example",
      async () => null,
      {},
      { ...adyntel, adyntelKey: undefined },
    ),
    (e: AdDiscoveryError) => e.code === "not_configured",
  );
  const wire = mcpServer({
    isError: true,
    content: [{ type: "text", text: "page not found" }],
  });
  const { assessment } = await withMetaAdsLookup(
    "shop.example",
    ([tool]) => tool.execute(args),
    {},
    adyntel,
    wire.fetch,
  );
  assert.match(JSON.stringify(assessment), /not_found/);
  assert.ok(wire.closed);
});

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
      assert.equal(String(url), "https://discovery.test/v1/ad-library/search");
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

test("Adyntel supplies required credential arguments privately from the server configuration", async () => {
  const wire = mcpServer(
    response({ results: [], is_result_complete: true }),
    "search_facebook_ads",
    ["api_key", "email", "company_domain"],
  );
  const { discovery, assessment } = await withMetaAdsLookup(
    "shop.example",
    async ([tool]) => {
      assert.deepEqual(tool.inputSchema.required, ["company_domain"]);
      return tool.execute({ ...args, api_key: "caller", email: "caller" });
    },
    {},
    adyntel,
    wire.fetch,
  );
  assert.deepEqual(wire.calls, [
    { ...args, email: adyntel.adyntelEmail, api_key: adyntel.adyntelKey },
  ]);
  assert.doesNotMatch(
    JSON.stringify({ discovery, assessment }),
    /server-fixture|ops@example|caller/,
  );
});

test("inventory follows continuations and marks a repeating Adyntel cursor partial", async () => {
  const wire = mcpServer([response(adPage), response(adPage)]);
  const progress: string[] = [];
  const result = await collectActiveAds("shop.example",
    async (page, status) => { progress.push(page + "-" + status); },
    (domain, run) => withMetaAdsLookup(domain, run, {}, adyntel, wire.fetch));
  assert.equal(wire.calls.length, 2);
  assert.deepEqual(progress, ["1-started", "1-completed", "2-started", "2-completed"]);
  assert.equal(result.coverage.complete, false);
  assert.ok(result.coverage.reasons.includes("Provider repeated a continuation."));
  assert.ok(result.destinations.length);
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
      if (++calls === 1) return { response: inventoryPage(false), next_request: { ...input, cursor: "second" } };
      assert.equal(input.cursor, "second");
      if (recover && calls === 3) return { response: inventoryPage(true) };
      throw new AdDiscoveryError("rate_limited", "busy", "melon-data", { retry_after_ms: 1500 });
    }), { wait: async ms => { waits.push(ms); } });
    assert.deepEqual(waits, recover ? [1500] : [1500, 2000]);
    assert.equal(result.coverage.complete, recover);
    assert.equal(result.coverage.partial, !recover);
    assert.equal(result.destinations.length, 1);
    assert.equal(result.coverage.reasons.includes("busy"), !recover);
  }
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
    if (input.domain) throw new AdDiscoveryError("ambiguous", "uncertain", "melon-data",
      { candidates: [{ page_id: "123", page_name: "Shop" }] });
    assert.equal(input.page_id, "123");
    return { response: inventoryPage(true) };
  });
  const result = await collectActiveAds("shop.example", async () => {}, lookup, { resolveAdvertiser: async () => "123" });
  assert.equal(result.coverage.complete, true);
  await assert.rejects(collectActiveAds("shop.example", async () => {}, lookup,
    { resolveAdvertiser: async () => "456" }), /uncertain/);
});
