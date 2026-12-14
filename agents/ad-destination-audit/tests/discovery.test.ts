import { resolveAdvertiser } from "../agent/lib/resolve-advertiser";
import test from "node:test";
import assert from "node:assert/strict";
import type { AdDiscovery, withMetaAdsLookup } from "@melon/tool-providers/ad-library";
import audit from "@melon/ad-destination-audit/definition";
import { z } from "zod";
import { discoveryItems, expandDomain } from "../agent/lib/discover-destinations";
import { auditItem } from "../agent/lib/audit-destination";
import { recheckReferences } from "../agent/lib/results";
import { discoveredDestination, discoveryCoverage } from "../contracts/discovery";

const report = async () => {};
const url = "https://shop.example/shoes?variant=42";
const ref = (adId: string, cardIndex: number | null) => ({
  advertiser: "Shoe shop",
  ad: adId,
  adId,
  cardIndex,
  adLibraryUrl: "https://www.facebook.com/ads/library/?id=" + adId,
});
const a = ref("101", 0),
  b = ref("102", null);
const sample: AdDiscovery = {
  provider: "melon-data",
  receiptId: "receipt-2",
  observedAt: "2026-03-03T10:00:00Z",
  destinations: [
    { ...a, url, active: true, creative: { ad: { headline: "Summer" }, card: { headline: "Save 30%" } } },
    { ...b, url, active: true, creative: { ad: { body: "Free delivery" } } },
    { ...a, cardIndex: 1, url: url + "&signature=private-signature", active: true },
  ],
  creatives: [
    {
      adId: "103",
      advertiser: "Shoe shop",
      active: true,
      ad: {
        body: "See our printed address shop.example/trail",
        description: "See also https://shop.example/temp?access_token=secret-creative",
      },
      cards: [],
    },
  ],
  coverage: {
    adsReturned: 3,
    adsWithoutDestination: 1,
    missingCardUrls: 0,
    complete: true,
    partial: false,
    truncated: false,
    reasons: [],
  },
  pages: [{ tool: "ad_library", input: { domain: "shop.example" }, status: "ok", receiptId: "receipt-2" }],
};
const bodyOf = (item: { input: unknown }) =>
  z.object({ coverage: discoveryCoverage }).parse(item.input).coverage;

test("inventory queues all active references once per exact URL and keeps gaps", async () => {
  const seeds = audit.prepare({ country: "de", domains: ["WWW.SHOP.EXAMPLE.", "shop.example", "other.example"] });
  assert.deepEqual(
    seeds.map((item) => item.label),
    ["shop.example", "other.example"],
  );
  const items = await expandDomain(seeds[0], { report }, async (_domain, _report, _lookup, options) => {
    assert.equal(options?.country, "DE");
    return sample;
  });
  assert.equal(bodyOf(items[0]).country, "DE");
  assert.equal(discoveredDestination.parse(items[1].input).country, "DE");
  const coverage = bodyOf(items[0]);
  assert.equal(coverage.destinationsSelected, 1);
  assert.equal(coverage.destinationsExcluded, 1);
  assert.equal(coverage.gaps![0].adId, "103");
  assert.deepEqual(
    discoveredDestination.parse(items[1].input).references.map((r) => r.adId),
    ["101", "102"],
  );
  assert.doesNotMatch(JSON.stringify(items), /private-signature|secret-creative/);
});

test("inventory preserves variants and excludes inactive and unknown placements", () => {
  const placements = Array.from({ length: 60 }, (_, i) => ({
    ...a,
    active: true,
    url: url + "&campaign=" + i,
  }));
  const items = discoveryItems("shop.example", {
    ...sample,
    destinations: [...placements, { ...b, active: false, url }, { ...b, adId: "unknown", active: null, url }],
  });
  assert.equal(items.length, 61);
  assert.deepEqual(
    items.slice(1).map((item) => discoveredDestination.parse(item.input).url),
    placements.map((p) => p.url),
  );
  assert.ok(bodyOf(items[0]).gaps?.some((gap) => gap.adId === "unknown"));
});

test("refresh preserves exact card positions first and follows same-ad exact-URL carousel moves", () => {
  const refs = [ref("101", 1), a, ref("101", 5), ref("101", null), ref("202", null), ref("404", 1)];
  const current = (id: string, index: number | null, click = url) => ({
    ...ref(id, index),
    url: click,
    active: true,
  });
  const result = recheckReferences(refs, url, {
    ...sample,
    destinations: [
      current("101", 0),
      current("101", 2),
      current("101", null),
      current("202", 0),
      current("404", 1, url + "9"),
    ],
  });
  assert.deepEqual(
    result.map((r) => [r.cardIndex, r.reconfirmed, r.reconfirmedCardIndex]),
    [
      [1, true, 2],
      [0, true, 0],
      [5, false, undefined],
      [null, true, null],
      [null, false, undefined],
      [1, false, undefined],
    ],
  );
});

test("the model decides on a refresh and different offers for a shared URL receive separate comparisons", async () => {
  const item = discoveryItems("shop.example", sample, "AT")[1];
  for (const refresh of [true, false]) {
    let calls = 0;
    const ads: typeof withMetaAdsLookup = async (_domain, run) => {
      const assessment = await run([
        {
          name: "ad_library",
          description: "look up active ads",
          inputSchema: {},
          execute: async (input) => {
            assert.equal(input.country, "AT");
            calls++;
            return { adId: "101" };
          },
        },
      ]);
      return {
        assessment,
        discovery: { ...sample, destinations: [{ ...a, url, active: true, cardIndex: 2 }] },
      };
    };
    const finding = await auditItem(
      item.input,
      {
        report,
        inspectPage: (_key, fetch) => fetch(),
        assessWithTools: async ({ input, tools }) => {
          const { references: refs } = discoveredDestination
            .extend({ landing: z.object({ observationId: z.string() }) })
            .parse(input);
          assert.deepEqual(
            refs.map((ref) => ref.creative),
            [sample.destinations[0].creative, sample.destinations[1].creative],
          );
          if (refresh)
            await tools.find((tool) => tool.name === "ad_library")!.execute({ domain: "shop.example" });
          return {
            status: "confirmed broken",
            primaryObservationId: "observation-1",
            evidence: "First card issue.",
            offerComparisons: refs.map((_, index) => ({
              referenceIndex: index,
              status: index ? "healthy" : "confirmed broken",
              advertisedOffer: index ? "Free delivery" : "Save 30%",
              observedOffer: null,
              evidence: "Model comparison.",
              observationIds: ["observation-1"],
            })),
          };
        },
      },
      {
        ads,
        web: async (_scope, run) =>
          run([
            {
              name: "inspect_page",
              description: "",
              inputSchema: {},
              execute: async () => ({ statusCode: 200, finalUrl: url, text: "Save 10%. Free delivery." }),
            },
          ]),
      },
    );
    assert.equal(calls, refresh ? 1 : 0);
    assert.equal(finding.adVerification, refresh ? "active" : undefined);
    assert.equal(finding.references![0].reconfirmedCardIndex, refresh ? 2 : undefined);
    assert.equal(finding.status, "confirmed broken");
    assert.deepEqual(
      finding.offerComparisons!.map((c) => c.status),
      ["confirmed broken", "healthy"],
    );
  }
});

test("failed and pending reviews retain their associations without becoming verdicts", () => {
  const items = discoveryItems("shop.example", sample);
  const partial = z
    .object({ coverage: z.array(z.object({ destinationsPending: z.number() })) })
    .parse(audit.finish([items[0].input]));
  assert.equal(partial.coverage[0].destinationsPending, 1);
  const report = z
    .object({
      failedReviews: z.array(discoveredDestination.extend({ reason: z.string() })),
      advertisers: z.array(z.unknown()),
      coverage: z.array(
        z.object({
          destinationsChecked: z.number(),
          destinationsFailed: z.number(),
          destinationsPending: z.number(),
        }),
      ),
    })
    .parse(audit.finish([items[0].input, audit.failedItem!(items[1].input)]));
  assert.equal(report.failedReviews[0].references.length, 2);
  assert.match(report.failedReviews[0].reason, /retry/);
  assert.deepEqual(report.coverage[0], {
    destinationsChecked: 0,
    destinationsFailed: 1,
    destinationsPending: 0,
  });
  assert.equal(report.advertisers.length, 0);
});

test("identity resolution can abstain and cannot invent or override a page ID", async () => {
  const options = [
    { page_name: "Field Supply", page_id: "1", landing_domains: ["fieldsupply.com"] },
    { page_name: "Other", page_id: "2" },
  ];
  for (const pageId of ["1", "2", "999", null]) {
    const result = await resolveAdvertiser("fieldsupply.com", options, {
      report,
      assessWithTools: async ({ tools }) => {
        assert.deepEqual(tools, []);
        return { pageId };
      },
    });
    assert.equal(result, pageId === "1" ? "1" : undefined);
  }
  let unsupportedCalls = 0;
  for (const candidates of [
    [],
    [{ ...options[0], landing_domains: ["unrelated.com"] }],
    [options[1]],
    [...options, options[0]],
    [{}],
  ])
    assert.equal(
      await resolveAdvertiser("fieldsupply.com", candidates, {
        report,
        assessWithTools: async () => { unsupportedCalls++; return { pageId: null }; },
      }),
      undefined,
    );
  assert.equal(unsupportedCalls, 0);
});
