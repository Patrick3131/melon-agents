import { searchAdPage } from "@melon/tool-providers/discovery";
import type { Watch } from "./capabilities";

export type Fields = Record<string, string>;
export type Ad = {
  id: string;
  owner: string;
  name: string;
  url: string;
  fields: Fields;
  delivery?: { start?: string; end?: string };
};
export type Page = {
  ads: Ad[];
  receipt: string;
  reportedTotal?: number;
  cursor?: string;
  gap?: string;
  cooldown?: number;
};
export type Search = (
  watch: Watch,
  country: string,
  cursor?: string,
  includeDates?: boolean,
) => Promise<Page>;

function text(value: unknown) {
  return typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
}
function destination(value?: string | null) {
  const url = URL.parse(value ?? "");
  if (!url || !/^https?:$/.test(url.protocol) || url.username || url.password) return "";
  for (const k of [...url.searchParams.keys()])
    if (/^(utm_.+|fbclid|gclid|msclkid)$/i.test(k)) url.searchParams.delete(k);
  url.searchParams.sort();
  return url.href;
}
function fields(parts: Record<string, unknown>) {
  return Object.fromEntries(Object.entries(parts).flatMap(([k, v]) => (text(v) ? [[k, text(v)]] : [])));
}

export function link(w: Watch, country: string) {
  const value = encodeURIComponent(w.value);
  return w.platform === "meta"
    ? "https://www.facebook.com/ads/library/?active_status=active&country=" +
        country +
        "&" +
        (w.kind === "page" ? "view_all_page_id=" : "q=") +
        value
    : "https://www.linkedin.com/ad-library/search?countries=" +
        country +
        "&" +
        (w.kind === "page" ? "companyIds=" : "keyword=") +
        value;
}

export function discovery(signal: AbortSignal, read = searchAdPage) {
  const timeout = () => AbortSignal.any([signal, AbortSignal.timeout(60000)]);
  const resolve = async (input: { platform: Watch["platform"]; country: string; company: string }) => {
    const { country, platform, company } = input;
    const url = URL.parse(company.includes("://") ? company : "https://" + company);
    if (!url || url.protocol !== "https:" || url.username || url.password || url.port)
      throw Error("Use a public HTTPS company URL");
    if (
      platform === "linkedin" &&
      (!/^(www\.)?linkedin\.com$/i.test(url.hostname) || !/^\/company\/[^/]+\/?$/.test(url.pathname))
    )
      throw Error("Provide a LinkedIn company URL");
    url.search = "";
    url.hash = "";
    const page =
      platform === "meta"
        ? await read({ platform, country, domain: url.hostname, max_ads: 30 }, timeout())
        : await read(
            { platform, country, linkedin_url: url.href, include_details: false, max_ads: 24 },
            timeout(),
          );
    const value = page.provider === "meta_ad_library" ? page.resolved_page?.page_id : page.resolved_page_id;
    const advertiser = page.advertisers?.find((a) => a.page_id === value);
    let name = advertiser && ("name" in advertiser ? advertiser.name : advertiser.page_name);
    // Sponsored employee posts may share a company ID but display the author's name.
    if (page.provider === "linkedin_ad_library" && value) {
      const names = new Set(
        page.ads
          .filter((a) => a.advertiser.page_id === value)
          .map((a) => a.advertiser.name)
          .filter(Boolean),
      );
      if (name) names.add(name);
      if (names.size > 1) {
        const normalize = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
        const slug = normalize(url.pathname.split("/")[2]);
        const match = [...names].find(
          (n) => n && slug && (normalize(n) === slug || normalize(n.replaceAll(".", "dot")) === slug),
        );
        if (!match)
          throw Object.assign(Error("Ambiguous LinkedIn advertiser"), {
            code: "ambiguous_linkedin_advertiser",
          });
        name = match;
      }
    }
    if (
      !value ||
      !/^\d+$/.test(value) ||
      !name ||
      page.country !== country ||
      (page.provider === "meta_ad_library") !== (platform === "meta")
    )
      throw Error("Unverified advertiser. Review the company source and market.");
    const watch: Watch = {
      platform,
      kind: "page",
      value,
      name,
      source: platform === "meta" ? url.origin : url.href,
    };
    return { watch, receipt: page.id, country };
  };
  const search: Search = async (w, country, cursor, includeDates = false) => {
    const selector = w.kind === "page" ? { page_id: w.value } : { keyword: w.value };
    const args = { country, ...selector, ...(cursor ? { cursor } : {}) };
    const p = await read(
      w.platform === "meta"
        ? { ...args, platform: "meta", active_only: true, max_ads: 30 }
        : { ...args, platform: "linkedin", include_details: includeDates, max_ads: 24, sort: "newest" },
      timeout(),
    );
    if (
      p.country !== country ||
      p.mode !== w.kind ||
      (p.provider === "meta_ad_library") !== (w.platform === "meta")
    )
      throw Error("Scope mismatch");
    const ads: Ad[] = [];
    let gap = "";
    if (p.provider === "meta_ad_library") {
      for (const a of p.ads) {
        const values = a.creative_truncated
          ? {}
          : fields({
              headline: a.headline,
              body: a.body,
              description: a.description,
              cta: a.cta,
              destination: destination(a.landing_url),
            });
        if (!a.creative_truncated)
          for (const [i, c] of (a.cards ?? []).entries()) {
            const card = fields({
              headline: c.headline,
              body: c.body,
              description: c.description,
              cta: c.cta,
              destination: destination(c.landing_url),
            });
            for (const [k, v] of Object.entries(card)) values["card " + i + " " + k] = v;
          }
        ads.push({
          id: a.archive_id,
          owner: a.page_id ?? "",
          name: a.page_name ?? "",
          fields: values,
          url: "https://www.facebook.com/ads/library/?id=" + encodeURIComponent(a.archive_id),
        });
      }
      if (!p.active_only) throw Error("Scope mismatch");
      if (p.pages.some((r) => r.ads !== r.returned)) gap = "unreconciled rows";
    } else {
      for (const a of p.ads)
        ads.push({
          id: a.ad_id,
          delivery:
            includeDates && a.transparency && (a.transparency.start_date || a.transparency.end_date)
              ? { start: a.transparency.start_date ?? undefined, end: a.transparency.end_date ?? undefined }
              : undefined,
          owner: a.advertiser.page_id ?? "",
          name: a.advertiser.name ?? "",
          url: a.detail_url ?? "https://www.linkedin.com/ad-library/detail/" + encodeURIComponent(a.ad_id),
          fields: fields({
            body: a.commentary_truncated ? "" : a.commentary,
            headline: a.headline,
            cta: a.cta,
            destination: destination(a.destination_url),
            carousel: a.carousel
              .map((c) => c.alt_text)
              .filter(Boolean)
              .join(" | "),
          }),
        });
      if (p.pages.some((r) => r.unresolved_cards)) gap = "unresolved cards";
    }
    if (w.kind === "page" && ads.some((a) => a.owner !== w.value)) throw Error("Advertiser mismatch");
    const problem = p.failed_pages[0];
    const failure = problem?.error_code;
    if (problem)
      gap = [failure, "stage" in problem && problem.stage, "reason" in problem && problem.reason]
        .filter(Boolean)
        .join(" ");
    else if (p.dropped || p.partial) gap = "lost rows";
    const next = !p.complete && !p.partial ? p.next_cursor || undefined : undefined;
    if (!next && (!p.complete || p.truncated)) gap ||= "sampled";
    return {
      ads,
      receipt: p.id,
      reportedTotal: p.provider === "linkedin_ad_library" ? (p.total_ads ?? undefined) : undefined,
      cursor: next,
      gap: gap || undefined,
      cooldown: failure === "ad_library_rate_limited" ? 60000 : undefined,
    };
  };
  return { resolve, search };
}
