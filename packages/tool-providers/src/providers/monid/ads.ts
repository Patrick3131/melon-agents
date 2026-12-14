import { advertiserSample } from "../../research/advertisers";
import { monid, record } from "./client";
import type { ProviderConfig } from "../../config";
import { AdDiscoveryError } from "../../ad-library/types";
import { nativeSchema } from "../../schema";

import { z } from "zod";
import type { AdCreativePart } from "../../ad-library/types";
import type { AdPage } from "../../ad-library/coverage";

// A server can return a presentation-only summary. Only attributable ad and
// card records can supply audit evidence, even if a summary contains URLs.
const nullableText = z.string().nullish();
const creative = z.object({
  page_name: nullableText,
  title: nullableText,
  headline: nullableText,
  body: z.union([z.string(), z.object({ text: nullableText })]).nullish(),
  link_description: nullableText,
  caption: nullableText,
  cta_text: nullableText,
  cta_type: nullableText,
  link_url: nullableText,
  offer: z.json().optional(),
});
function copy(fields?: z.infer<typeof creative> | null): AdCreativePart {
  if (!fields) return {};
  const values = {
    headline: fields.title ?? fields.headline,
    body: typeof fields.body === "string" ? fields.body : fields.body?.text,
    description: fields.link_description,
    caption: fields.caption,
    cta: fields.cta_text,
    ctaType: fields.cta_type,
    landingUrl: fields.link_url,
  };
  return {
    ...Object.fromEntries(
      Object.entries(values).filter(([, v]) => typeof v === "string"),
    ),
    ...(fields.offer !== undefined && { offer: fields.offer }),
  };
}
const placement = z.object({
  ad_archive_id: nullableText,
  page_name: nullableText,
  is_active: z.boolean().nullish(),
  snapshot: creative
    .extend({ cards: z.array(creative.nullable()).nullish() })
    .nullish(),
});
export const adSearch = z.strictObject({
  query: z.string().trim().min(1).max(120),
  country: z
    .string()
    .regex(/^[A-Z]{2}$/)
    .optional(),
});
export const adDefinition = {
  name: "search_facebook_ads",
  description:
    "Monid · Sample up to ten active Meta ads matching a product, topic or domain. Coverage is partial.",
  inputSchema: nativeSchema(z.toJSONSchema(adSearch)),
};
async function sample(
  config: ProviderConfig,
  input: z.infer<typeof adSearch>,
  signal?: AbortSignal,
  request = fetch,
) {
  const url = new URL("https://www.facebook.com/ads/library/");
  url.search = new URLSearchParams({
    active_status: "active",
    ad_type: "all",
    country: input.country ?? "US",
    q: input.query,
    search_type: "keyword_unordered",
    media_type: "all",
  }).toString();
  const output = await monid(config, signal, request).run(
    "apify",
    "/curious_coder/facebook-ads-library-scraper",
    { urls: [{ url: url.href }], count: 10 },
  );
  const items = Array.isArray(output) ? output : record(output).items;
  if (!Array.isArray(items)) throw Error("Invalid Monid ads response.");
  return items.slice(0, 10).flatMap((item) => {
    const ad = placement.safeParse(item).data;
    if (!ad?.ad_archive_id || !ad.snapshot || ad.is_active !== true) return [];
    return [
      {
        id: ad.ad_archive_id,
        advertiser: ad.page_name || ad.snapshot.page_name,
        active: true,
        ad: copy(ad.snapshot),
        cards: (ad.snapshot.cards ?? []).map(copy),
      },
    ];
  });
}
const note =
  "Meta keyword sample only. Verify advertiser identity and coverage.";
export async function adRows(
  config: ProviderConfig,
  input: z.infer<typeof adSearch>,
  signal: AbortSignal,
) {
  const ads = await sample(config, input, signal);
  return {
    note,
    rows: advertiserSample(ads.map(a => ({
      id: a.id, advertiser: a.advertiser, active: a.active,
      landing: a.ad.landingUrl ?? a.cards.find(c => c.landingUrl)?.landingUrl,
      headline: a.ad.headline,
      body: [a.ad.body, ...a.cards.map(c => c.headline)].filter(Boolean).join(" · "),
    })), input.country ?? "US"),
  };
}
export function lookup(
  config: ProviderConfig,
  domain: string,
  signal?: AbortSignal,
  request = fetch,
) {
  if (!config.monidKey)
    throw new AdDiscoveryError("not_configured", "Set MONID_API_KEY.", "monid");
  return {
    ...adDefinition,
    async execute(args: Record<string, unknown>): Promise<AdPage> {
      const input = adSearch.parse(args);
      const ads = await sample(config, input, signal, request);
      const target = domain.toLowerCase().replace(/^www\./, "");
      function scoped(part: AdCreativePart) {
        const host = part.landingUrl && URL.parse(part.landingUrl)?.hostname;
        if (host && (host === target || host.endsWith("." + target)))
          return part;
        return { ...part, landingUrl: undefined };
      }
      return {
        ads: ads
          .map((a) => ({ ...a, ad: scoped(a.ad), cards: a.cards.map(scoped) }))
          .filter((a) => a.ad.landingUrl || a.cards.some((c) => c.landingUrl)),
        complete: false,
        partial: true,
        truncated: true,
        reasons: [note],
      };
    },
  };
}
