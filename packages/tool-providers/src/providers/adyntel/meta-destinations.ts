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
const envelope = z.object({
  results: z.array(z.unknown()),
  continuation_token: nullableText,
  is_result_complete: z.boolean().optional(),
});

export function adyntelAdPage(value: unknown): AdPage {
  const parsed = envelope.safeParse(value);
  if (!parsed.success)
    return {
      ads: [],
      complete: false,
      partial: true,
      truncated: false,
      reasons: ["Adyntel returned no structured ad and card records."],
    };
  const { results, continuation_token, is_result_complete } = parsed.data;
  const page: AdPage = {
    ads: [],
    complete: is_result_complete ?? null,
    partial: false,
    truncated: !!continuation_token,
    reasons: [],
  };
  if (continuation_token) page.reasons.push("additional_pages");
  if (!continuation_token && is_result_complete === false) {
    page.partial = true;
    page.reasons.push("incomplete_page");
  }
  for (const raw of results.flat()) {
    const parsedAd = placement.safeParse(raw);
    if (
      !parsedAd.success ||
      (!parsedAd.data.snapshot && parsedAd.data.is_active !== false)
    ) {
      page.partial = true;
      if (!page.reasons.includes("missing_ad_snapshot"))
        page.reasons.push("missing_ad_snapshot");
    }
    const ad = parsedAd.data;
    page.ads.push({
      id: ad?.ad_archive_id,
      advertiser: ad?.page_name || ad?.snapshot?.page_name,
      active: ad?.is_active,
      ad: copy(ad?.snapshot),
      cards: (ad?.snapshot?.cards ?? []).map(copy),
    });
  }
  return page;
}
