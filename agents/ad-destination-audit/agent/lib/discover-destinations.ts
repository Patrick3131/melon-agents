import { country as countryCode } from "../../contracts/input";
import { resolveAdvertiser } from "./resolve-advertiser";
import { PermanentError, canPersistUrl, type Item, type RunContext } from "@melon/agent-contract";
import { AdDiscoveryError, collectActiveAds, type AdDiscovery } from "@melon/tool-providers/ad-library";
import { z } from "zod";
import { discoveryCoverage, type discoveredDestination } from "../../contracts/discovery";
import { exampleAds, exampleDomain } from "../../examples/pages";
import { evidenceJson } from "./evidence";

export function discoveryItems(
  domain: string,
  result: Omit<AdDiscovery, "provider"> & { provider: AdDiscovery["provider"] | "bundled example" },
  country?: string,
): Item[] {
  const byUrl = new Map<string, z.infer<typeof discoveredDestination>>();
  const inventory = new Map<string, boolean | null>();
  for (const ad of result.creatives ?? []) inventory.set(ad.adId, ad.active);
  const excluded = new Set<string>();
  const linked = new Set<string>();
  for (const source of result.destinations) {
    const { adId, cardIndex, advertiser, ad, url, creative } = source;
    if (!inventory.has(adId)) inventory.set(adId, source.active ?? null);
    if (inventory.get(adId) !== true) continue;
    if (!canPersistUrl(url) || !z.httpUrl().safeParse(url).success) {
      excluded.add(url);
      continue;
    }
    linked.add(adId);
    let row = byUrl.get(url);
    if (!row) {
      row = { ...(country && { country }), advertiser, ad, url, domain, references: [] };
      byUrl.set(url, row);
    }
    if (row.references.some((ref) => ref.adId === adId && ref.cardIndex === cardIndex)) continue;
    row.references.push({
      advertiser,
      ad,
      adId,
      cardIndex,
      source: "provider click field",
      activeAtDiscovery: true,
      adLibraryUrl: "https://www.facebook.com/ads/library/?id=" + encodeURIComponent(adId),
      ...(creative && {
        creative: {
          ad: evidenceJson(creative.ad),
          ...(creative.card && { card: evidenceJson(creative.card) }),
        },
      }),
    });
  }
  const active = [...inventory].filter(([, state]) => state === true).map(([id]) => id);
  const unknown = [...inventory].filter(([, state]) => state === null).map(([id]) => id);
  const gaps = active
    .filter((id) => !linked.has(id))
    .map((adId) => ({ adId, reason: "No reviewable click destination." }));
  gaps.push(...unknown.map((adId) => ({ adId, reason: "Active status unavailable." })));
  const summary = discoveryCoverage.parse(
    evidenceJson({
      ...result.coverage,
      ...(country && { country }),
      domain,
      provider: result.provider,
      observedAt: result.observedAt,
      receiptId: result.receiptId,
      status: inventory.size
        ? "discovered"
        : result.pages?.some((p) => p.status === "error")
          ? "error"
          : "unresolved",
      activeAdIds: active,
      inactiveAds: [...inventory.values()].filter((state) => state === false).length,
      adsWithoutDestination: active.length - linked.size,
      destinationsSelected: byUrl.size,
      destinationsExcluded: excluded.size,
      gaps,
      pages: result.pages ?? [],
    }),
  );
  return [
    {
      phase: "prepare",
      label: "Discovery coverage for " + domain,
      title: "Inventory summary · " + domain,
      input: { coverage: summary },
    },
    ...Array.from(byUrl.values(), (row) => ({
      label: row.ad,
      title: new URL(row.url).pathname.split("/").filter(Boolean).pop()?.replaceAll("-", " ") || row.ad,
      description: row.url,
      input: row,
    })),
  ];
}

export async function expandDomain(
  item: Item,
  context: RunContext,
  collect = collectActiveAds,
): Promise<Item[]> {
  const { domain, country } = z.object({ domain: z.string(), country: countryCode.default("US") }).parse(item.input);
  let items: Item[];
  try {
    const discovery =
      domain === exampleDomain
        ? {
            provider: "bundled example" as const,
            observedAt: new Date().toISOString(),
            receiptId: null,
            destinations: exampleAds.map(({ advertiser, ad, url, body }, i) => ({
              advertiser,
              ad,
              url,
              adId: "example-" + (i + 1),
              active: true,
              cardIndex: null,
              creative: { ad: { headline: ad, body, landingUrl: url } },
            })),
            coverage: {
              adsReturned: exampleAds.length,
              adsWithoutDestination: 0,
              missingCardUrls: 0,
              truncated: false,
              partial: false,
              complete: true,
              reasons: [],
            },
          }
        : await collect(
            domain,
            async (page, status, retry) => {
              if (context.isActive && !(await context.isActive()))
                throw new Error("Run is no longer active.");
              const title =
                status === "retry" && retry
                  ? "Retry page " + page + " in " + retry.delayMs / 1000 + "s"
                  : "Inventory page " + page + " " + status;
              await context.report(["inventory", page, status, retry?.attempt ?? 0].join("-"), title, {
                domain,
                page,
                status,
                ...(retry && { kind: "retry", ...retry }),
              });
            },
            undefined,
            { country, resolveAdvertiser: (raw) => resolveAdvertiser(domain, raw, context) },
          );
    items = discoveryItems(domain, discovery, domain === exampleDomain ? undefined : country);
  } catch (error) {
    if (!(error instanceof AdDiscoveryError)) throw error;
    if (error.code === "not_configured" || error.code === "authentication") {
      await context.report("discovery", "Ad library configuration required", {
        domain,
        provider: error.provider,
        code: error.code,
        error: error.message,
      });
      throw new PermanentError(error.message);
    }
    const summary = discoveryCoverage.parse({
      domain,
      country,
      status: error.code === "not_found" || error.code === "ambiguous" ? "unresolved" : "error",
      provider: error.provider,
      observedAt: new Date().toISOString(),
      receiptId: null,
      adsReturned: 0,
      adsWithoutDestination: 0,
      missingCardUrls: 0,
      truncated: false,
      partial: true,
      complete: false,
      reasons: [error.message],
      destinationsSelected: 0,
      destinationsExcluded: 0,
    });
    items = [
      {
        phase: "prepare",
        label: "Discovery coverage for " + domain,
        title: "Inventory summary · " + domain,
        input: { coverage: summary },
      },
    ];
  }
  await context.report("discovery", "Meta ad discovery for " + domain, items[0].input);
  return items;
}
