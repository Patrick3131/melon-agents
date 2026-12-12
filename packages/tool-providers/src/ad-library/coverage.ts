import type { AdProvider } from "../config";
import type { AdCreativePart, AdDiscovery } from "./types";

/** Only fields backed by an individual ad can become a destination observation. */
export interface AdPlacement {
  id?: string | null;
  advertiser?: string | null;
  active?: unknown;
  ad: AdCreativePart;
  cards: AdCreativePart[];
  templateFields?: string[];
  representativeCardIndex?: number;
}
export interface AdPage {
  ads: AdPlacement[];
  complete: boolean | null;
  partial: boolean;
  truncated: boolean;
  reasons: string[];
  receiptId?: string;
}

function clickUrl(value?: string | null): value is string {
  if (!value) return false;
  const url = URL.parse(value);
  return (
    !!url &&
    ["https:", "http:"].includes(url.protocol) &&
    !url.username &&
    !url.password
  );
}

export function destinationSample(
  provider: AdProvider,
  domain: string,
  page: AdPage,
): AdDiscovery {
  const reasons = new Set(page.reasons);
  const result: AdDiscovery = {
    provider,
    observedAt: new Date().toISOString(),
    receiptId: page.receiptId ?? null,
    destinations: [],
    creatives: [],
    coverage: {
      adsReturned: page.ads.length,
      adsWithoutDestination: 0,
      missingCardUrls: 0,
      complete: page.truncated || page.partial ? false : page.complete,
      partial: page.partial,
      truncated: page.truncated,
      reasons: [],
    },
  };
  for (const ad of page.ads) {
    const before = result.destinations.length;
    if (!ad.id) {
      reasons.add("missing_ad_identity");
      result.coverage.partial = true;
      result.coverage.complete = false;
    }
    const advertiser = ad.advertiser || domain;
    const active = typeof ad.active === "boolean" ? ad.active : null;
    if (ad.id)
      result.creatives!.push({
        adId: ad.id,
        advertiser,
        active,
        ad: ad.ad,
        cards: ad.cards,
        ...(ad.templateFields && { templateFields: ad.templateFields }),
        ...(ad.representativeCardIndex !== undefined && {
          representativeCardIndex: ad.representativeCardIndex,
        }),
      });
    function add(creative: AdCreativePart, cardIndex: number | null) {
      const url = creative.landingUrl;
      if (!clickUrl(url)) {
        if (cardIndex !== null) result.coverage.missingCardUrls++;
        return;
      }
      if (!ad.id) return;
      result.destinations.push({
        advertiser,
        adId: ad.id,
        ad: cardIndex === null ? ad.id : `${ad.id} · card ${cardIndex + 1}`,
        cardIndex,
        url,
        active,
        creative: { ad: ad.ad, ...(cardIndex !== null && { card: creative }) },
      });
    }
    add(ad.ad, null);
    ad.cards.forEach(add);
    if (result.destinations.length === before)
      result.coverage.adsWithoutDestination++;
  }
  result.coverage.reasons = [...reasons];
  return result;
}
