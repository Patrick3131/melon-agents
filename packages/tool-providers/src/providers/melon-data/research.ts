import { dataToolMetadata, type DataTool } from "./metadata";
import { advertiserSample } from "../../research/advertisers";
import * as data from "@melonlabs/melon-data";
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
    definition: DataTool<T>,
    execute: (input: Static<T>, options: Options) => Promise<Result>,
  ) {
    const { parameters } = definition;
    const metadata = dataToolMetadata(definition);
    const schema = metadata.inputSchema;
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
      ...metadata,
      inputSchema,
      async run(args: Record<string, unknown>, signal: AbortSignal): Promise<Result> {
        if (!Check(parameters, args))
          return {
            rows: [],
            note: "Invalid parameters. " + (inputSchema.description ?? "Check the tool schema."),
          };
        const env = { DISCOVERY_BASE_URL: serviceOrigin(config.discoveryUrl ?? "", "DISCOVERY_BASE_URL") };
        return execute(args as Static<T>, { signal, env });
      },
    };
  }
  const web = [
    tool("web", data.webAnswerToolDefinition, async (p, o) => {
      const r = await data.askWeb(p, o);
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
  ];
  function responseTool<T extends TSchema, R>(
    group: ResearchGroup,
    definition: DataTool<T>,
    execute: (input: Static<T>, options: Options) => Promise<{
      text: string; details: { response?: R; status: string };
    }>,
    project: (response: R, status: string) => Result,
  ) {
    return tool(group, definition, async (input, options) => {
      const { text, details } = await execute(input, options);
      return details.response == null
        ? { rows: [], note: text }
        : project(details.response, details.status);
    });
  }
  const youtube = [
    responseTool("youtube", data.youtubeSearchDefinition, data.executeYoutubeSearch, r => {
      return {
        rows: r.results.map((v) => ({
          url: v.url,
          title: v.title,
          excerpt: join(v.channel, v.channel_id, v.video_id, "Search match. Verify authorship."),
          published: v.published_text,
        })),
      };
    }),
    responseTool("youtube", data.youtubeChannelDefinition, data.executeYoutubeChannel, r => {
      const c = r.channel;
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
    responseTool("youtube", data.youtubeVideoDefinition, data.executeYoutubeVideo, v => {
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
    responseTool("youtube", data.youtubeTranscriptDefinition, data.executeYoutubeTranscript, v => {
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
        note: data.transcriptProgress(v).note,
      };
    }),
  ];
  function post(p: Awaited<ReturnType<typeof data.getSocialPost>>["post"]) {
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
  type Sample = data.SocialScanResponse | Awaited<ReturnType<typeof data.getSocialProfilePosts>>;
  const social = [
    responseTool("social", data.socialProfileDefinition, data.executeSocialProfile, r => {
      const s = r.profile;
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
    responseTool("social", data.socialPostDefinition, data.executeSocialPost, r => {
      return { rows: [post(r.post)] };
    }),
    responseTool<typeof data.socialProfilePostsDefinition.parameters, Sample>(
      "social", data.socialProfilePostsDefinition, data.executeSocialProfilePosts, (r, status) => ({
        rows: r.posts.map(post),
        note: status === "partial" ? "Partial post sample" : undefined,
        next: data.socialScanContinuation(r),
      }),
    ),
  ];
  const library = tool("ads", data.adLibrarySearchDefinition, async (input, o) => {
    let result: data.AdSearchResult;
    try {
      result = await data.searchAds(input, o);
    } catch (error) {
      if (!(error instanceof data.AdLibraryClientError)) throw error;
      return { rows: [], note: data.adSearchFailure(input, error).text };
    }
    const { response: r } = result;
    const { next, note: progress } = data.adSearchProgress(result);
    if ("ad" in r) {
      const { ad } = r;
      return {
        rows: [{
          url: ad.detail_url ?? "https://www.linkedin.com/ad-library/detail/" + ad.ad_id,
          title: ad.headline ?? ad.advertiser.name ?? ad.ad_id,
          excerpt: join(ad.commentary, ad.cta),
        }],
      };
    }
    const p = input;
    const note = join("Ad library sample only. Verify advertiser identity, market and dates.", progress);
    if (r.provider === "google_ads_transparency") {
      return {
        note,
        next,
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
    if (r.provider === "linkedin_ad_library") {
      return {
        note,
        next,
        rows: r.ads.map((a) => ({
          url: a.detail_url ?? "https://www.linkedin.com/ad-library/detail/" + a.ad_id,
          title: a.headline ?? a.advertiser.name ?? a.ad_id,
          excerpt: join(a.advertiser.name, a.commentary, a.destination_url),
        })),
      };
    }
    const meta = { domain: p.domain?.toLowerCase().replace(/^www\./, "") };
    if (p.keyword && !meta.domain && !p.page_id) {
      return {
        note,
        next,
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
      next,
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
            typeof a.active === "boolean" ? (a.active ? "Active" : "Inactive") : "Status unknown",
            p.country,
            a.page_name,
            a.body,
            a.landing_url?.split("?")[0],
          ),
          published: typeof a.start_at === "string" ? a.start_at : null,
        })),
    };
  });
  const reddit = tool("reddit", data.redditDefinition, async (p, o) => {
    const details = await data.fetchReddit(p, o.signal, { env: o.env });
    if (details.status !== "ok") return { rows: [], note: data.formatReddit(details) };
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
