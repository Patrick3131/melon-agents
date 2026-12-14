import { advertiserSample } from "../../research/advertisers";
import * as pi from "@melonlabs/melon-data";
import type { Static, TSchema } from "typebox";
import { Check } from "typebox/value";
import { nativeSchema } from "../../schema";
import { type ProviderConfig, serviceOrigin } from "../../config";
import type { ResearchResult as Result, Observation, ResearchGroup } from "../../research/types";

type Options = { signal: AbortSignal; env: Record<string, string> };
const join = (...values: unknown[]) => values.filter((v) => v != null && v !== "").join(" · ");
export function melonResearch(config: ProviderConfig) {
  function tool<T extends TSchema>(
    group: ResearchGroup,
    definition: { name: string; description: string; parameters: T },
    execute: (input: Static<T>, options: Options) => Promise<Result>,
  ) {
    const { name, description, parameters } = definition;
    const schema = nativeSchema(parameters);
    // OpenAI-compatible endpoints require an object at the root. Preserve the
    // original union for execution validation (URL vs handle vs video ID, etc.).
    const variants = Array.isArray(schema.anyOf)
      ? (schema.anyOf as { properties: object; required: string[] }[])
      : null;
    const inputSchema = variants
      ? nativeSchema({
          type: "object",
          additionalProperties: false,
          properties: Object.assign({}, ...variants.map((v) => v.properties)),
          description: "Supply one of: " + variants.map((v) => v.required.join(" + ")).join(" or "),
        })
      : schema;
    return {
      group,
      name,
      description,
      inputSchema,
      async run(args: Record<string, unknown>, signal: AbortSignal): Promise<Result> {
        if (!Check(parameters, args))
          return {
            rows: [],
            note: "Invalid parameters. " + (inputSchema.description ?? "Check the tool schema."),
          };
        const env: Record<string, string> =
          name === pi.searxngToolDefinition.name
            ? { SEARXNG_URL: serviceOrigin(config.searxngUrl ?? "", "SEARXNG_URL") }
            : { DISCOVERY_BASE_URL: serviceOrigin(config.discoveryUrl ?? "", "DISCOVERY_BASE_URL") };
        return execute(args as Static<T>, { signal, env });
      },
    };
  }
  const web = [
    tool("web", pi.webAnswerToolDefinition, async (p, o) => {
      const r = await pi.askWeb(p, o);
      return {
        content: r.answer.trim(),
        rows: r.sources.map((s) => ({
          url: s.url,
          title: s.title || s.url,
          excerpt: r.answer.split("\n").find(line => line.includes(s.url) && line.length <= 700) ?? "",
        })),
        note: r.gaps.length ? "Partial web coverage" : undefined,
      };
    }),
    tool("web", pi.searxngToolDefinition, async ({ max_results, time_range, ...p }, o) => {
      const { details } = await pi.searchSearxng(
        { ...p, maxResults: max_results, timeRange: time_range },
        o,
      );
      return {
        rows: details.results.map((s) => ({
          url: s.url,
          title: s.title,
          excerpt: s.content ?? "Search match only",
          published: s.publishedDate,
        })),
      };
    }),
  ];
  const youtube = [
    tool("youtube", pi.youtubeSearchDefinition, async (p, o) => {
      const r = await pi.searchYoutube({ max_results: 5, ...p }, o);
      return {
        rows: r.results.map((v) => ({
          url: v.url,
          title: v.title,
          excerpt: join(v.channel, v.channel_id, v.video_id, "Search match. Verify authorship."),
          published: v.published_text,
        })),
      };
    }),
    tool("youtube", pi.youtubeChannelDefinition, async (p, o) => {
      const r = await pi.getYoutubeChannel(p, o),
        c = r.channel;
      return {
        rows: [
          {
            url: c.canonical_url,
            title: c.title ?? c.channel_id,
            excerpt: join(
              c.handle,
              c.subscriber_count_text,
              r.about?.links.map((l) => l.url).join(" "),
              r.about?.description,
            ),
          },
          ...r.videos.map((v) => ({
            url: v.url,
            title: v.title,
            excerpt: join(c.title, v.video_id, v.view_count == null ? null : v.view_count + " views"),
            published: v.published_at ?? v.published_text,
          })),
        ],
        next: r.next_cursor ?? undefined,
      };
    }),
    tool("youtube", pi.youtubeVideoDefinition, async (p, o) => {
      const v = await pi.getYoutubeVideo(p, o);
      return {
        rows: [
          {
            url: v.url,
            title: v.title,
            excerpt: join(v.channel, v.view_count == null ? null : v.view_count + " views", v.description),
            published: v.published_at,
          },
        ],
      };
    }),
    tool("youtube", pi.youtubeTranscriptDefinition, async (p, o) => {
      const v = await pi.getYoutubeTranscript(p, o);
      const { video_id, language, language_kind, truncated, window_start_ms, next_start_ms, text } = v;
      return {
        transcript: {
          video_id, language, language_kind, truncated, window_start_ms, next_start_ms, text,
          segments: v.segments.map(({ start_ms, duration_ms, text }) => ({ start_ms, duration_ms, text })),
        },
        rows: [
          {
            url: "https://www.youtube.com/watch?v=" + v.video_id,
            title: v.title,
            excerpt: join(v.channel, language, language_kind, (text ?? v.segments[0]?.text)?.slice(0, 240)),
          },
        ],
        note: truncated ? (next_start_ms == null ? "Partial transcript. No continuation supplied."
          : "Partial transcript. Continue with start_ms set to transcript.next_start_ms.") : undefined,
      };
    }),
  ];
  function post(p: Awaited<ReturnType<typeof pi.getSocialPost>>["post"]) {
    return {
      url: p.url,
      title: join(p.author.username, p.content_type),
      excerpt: join(
        p.is_paid_partnership ? "Paid partnership" : null,
        p.caption || p.accessibility_caption,
        p.view_count == null ? null : p.view_count + " views",
        p.like_count == null ? null : p.like_count + " likes",
        p.comment_count == null ? null : p.comment_count + " comments",
      ),
      published: p.published_at,
    };
  }
  const social = [
    tool("social", pi.socialProfileDefinition, async (p, o) => {
      const { profile: s } = await pi.getSocialProfile(p, o);
      return {
        rows: [
          {
            url: s.url,
            title: s.full_name ?? s.username,
            excerpt: join(
              s.username,
              s.is_verified ? "Verified" : null,
              s.follower_count == null ? null : s.follower_count + " followers",
              s.biography,
            ),
          },
        ],
      };
    }),
    tool("social", pi.socialPostDefinition, async (p, o) => ({
      rows: [post((await pi.getSocialPost(p, o)).post)],
    })),
    tool("social", pi.socialProfilePostsDefinition, async (p, o) => {
      const r =
        "scan_id" in p
          ? await pi.getSocialScan({ scan_id: String(p.scan_id) }, o)
          : await pi.getSocialProfilePosts(p, o);
      return {
        rows: r.posts.map(post),
        note:
          r.pending_posts || r.failed_posts.length || ("partial" in r && r.partial)
            ? "Partial post sample"
            : undefined,
        next: r.pending_posts ? (r.scan_id ?? undefined) : undefined,
      };
    }),
  ];
  const library = tool("ads", pi.adLibrarySearchDefinition, async ({ platform, ad_id, ...p }, o) => {
    if (ad_id) {
      if (platform !== "linkedin") return { rows: [], note: "ad_id is for LinkedIn only." };
      const { ad } = await pi.getLinkedInAdDetail({ ad_id }, o);
      return {
        rows: [
          {
            url: ad.detail_url ?? "https://www.linkedin.com/ad-library/detail/" + ad_id,
            title: ad.headline ?? ad.advertiser.name ?? ad_id,
            excerpt: join(ad.commentary, ad.cta),
          },
        ],
      };
    }
    const request = {
      ...p,
      timeout_ms: p.timeout_ms ?? 45000,
      max_ads: p.max_ads ?? 10,
    };
    const note = "Ad library sample only. Verify advertiser identity, market and dates.";
    if (platform === "google") {
      const r = await pi.searchGoogleAds(request as pi.GoogleAdsParams, o);
      return {
        note,
        next: r.next_cursor ?? undefined,
        rows: r.ads
          .filter((a) => a.advertiser_id)
          .map((a) => ({
            url:
              "https://adstransparency.google.com/advertiser/" +
              a.advertiser_id +
              "/creative/" +
              a.archive_id,
            title: a.ad_copy?.headline ?? a.advertiser_name ?? a.archive_id,
            excerpt: join(
              a.advertiser_name,
              a.domain,
              a.format,
              a.ad_copy?.description,
              a.first_shown,
              a.last_shown,
            ),
          })),
      };
    }
    if (platform === "linkedin") {
      const r = await pi.searchLinkedInAds(request as pi.LinkedInAdsParams, o);
      return {
        note,
        next: r.next_cursor ?? undefined,
        rows: r.ads.map((a) => ({
          url: a.detail_url ?? "https://www.linkedin.com/ad-library/detail/" + a.ad_id,
          title: a.headline ?? a.advertiser.name ?? a.ad_id,
          excerpt: join(a.advertiser.name, a.commentary, a.destination_url),
        })),
      };
    }
    const meta = { ...request, domain: p.domain?.toLowerCase().replace(/^www\./, "") };
    const r = await pi.searchAdLibrary(meta as pi.AdLibraryParams, o);
    if (p.keyword && !meta.domain && !p.page_id) {
      return {
        note: r.partial || !r.complete ? note + " Partial coverage." : note,
        next: r.next_cursor ?? undefined,
        rows: advertiserSample(r.ads.map(a => ({
          id: a.archive_id, pageId: a.page_id, advertiser: a.page_name,
          landing: a.landing_url, active: typeof a.active === "boolean" ? a.active : null,
          headline: typeof a.headline === "string" ? a.headline : null,
          body: typeof a.body === "string" ? a.body : null,
          published: typeof a.start_at === "string" ? a.start_at : null,
        })), p.country ?? "US", p.active_only ?? true),
      };
    }
    return {
      note,
      next: r.next_cursor ?? undefined,
      rows: r.ads
        .filter(
          (a) =>
            !meta.domain ||
            URL.parse(a.landing_url ?? "")?.hostname.replace(/^www\./, "") === meta.domain ||
            URL.parse(a.landing_url ?? "")?.hostname.endsWith("." + meta.domain),
        )
        .map((a) => ({
          url: "https://www.facebook.com/ads/library/?id=" + a.archive_id,
          title: String(a.headline || a.page_name || a.archive_id),
          excerpt: join(
            a.active ? "Active" : "Inactive",
            p.country,
            a.page_name,
            a.body,
            a.landing_url?.split("?")[0],
          ),
          published: typeof a.start_at === "string" ? a.start_at : null,
        })),
    };
  });
  const reddit = tool("reddit", pi.redditDefinition, async (p, o) => {
    const { details } = await pi.researchReddit(
      {
        ...p,
        ...(p.action === "thread" ? { max_comments: p.max_comments ?? 5 } : { limit: p.limit ?? 5 }),
      },
      o.signal,
      { env: o.env },
    );
    if (details.status !== "ok") return { rows: [], note: "Reddit unavailable: " + details.error.code };
    const r = details.response as Record<string, unknown>;
    const rows: Observation[] = [];
    for (const items of [r.posts, r.post ? [r.post] : [], r.comments, r.subreddits]) {
      if (!Array.isArray(items)) continue;
      for (const v of items) {
        const url = v.url ?? v.evidence_url;
        if (typeof url === "string")
          rows.push({
            url,
            title: v.title ?? v.name ?? "Reddit comment",
            excerpt: join(v.subreddit, v.body || v.snippet || v.description),
            published: v.index_published_date,
          });
      }
    }
    return {
      rows,
      note: "Anecdotal sample. Do not infer prevalence.",
      next: typeof r.next_cursor === "string" ? r.next_cursor : undefined,
    };
  });
  const ads = {
    ...library,
    async run(args: Record<string, unknown>, signal: AbortSignal) {
      const result = await library.run(args, signal);
      return { ...result, provider: result.rows.length ? String(args.platform) + "_ads" : undefined };
    },
  };
  return { web, ads, youtube, social, reddit };
}
