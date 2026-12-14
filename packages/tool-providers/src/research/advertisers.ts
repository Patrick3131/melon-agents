import type { Observation } from "./types";

type Ad = {
  id: string;
  pageId?: string | number | null;
  advertiser?: string | null;
  landing?: string | null;
  active?: boolean | null;
  headline?: string | null;
  body?: string | null;
  published?: string | null;
};

// Give distinct advertisers the first slots in bounded research samples.
// Inventory audits use the original provider order and all creatives.
export function advertiserSample(ads: Ad[], country: string, activeOnly = true): Observation[] {
  const groups = new Map<string, Observation[]>();
  const seen = new Set<string>();
  for (const ad of ads) {
    if (!ad.id || seen.has(ad.id) || (activeOnly && ad.active !== true)) continue;
    seen.add(ad.id);
    const url = URL.parse(ad.landing ?? "");
    const host = url && /^https?:$/.test(url.protocol) ? url.hostname.replace(/^www\./, "") : "";
    const name = ad.advertiser?.trim().replace(/\s+/g, " ");
    const key = ad.pageId ? "page:" + ad.pageId : name ? name.toLowerCase() + "/" + host : host || ad.id;
    const rows = groups.get(key) ?? [];
    rows.push({
      url: "https://www.facebook.com/ads/library/?id=" + encodeURIComponent(ad.id),
      title: name || ad.headline || ad.id,
      excerpt: [
        ad.active == null ? "Status unknown" : ad.active ? "Active" : "Inactive",
        country, host, name, ad.headline, ad.body,
        url && host && !url.username && !url.password ? url.origin + url.pathname : null,
      ].filter(Boolean).join(" · "),
      published: ad.published ?? null,
    });
    groups.set(key, rows);
  }
  const result: Observation[] = [];
  for (let i = 0; result.length < seen.size; i++) {
    for (const rows of groups.values()) if (rows[i]) result.push(rows[i]);
  }
  return result;
}
