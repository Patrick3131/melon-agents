import { z } from "zod";
import type { ProviderConfig } from "../../config";
import type {
  ResearchTool,
  ResearchGroup,
  ResearchResult,
} from "../../research/types";
import { nativeSchema } from "../../schema";
import { monid, record } from "./client";
import { adSearch, adRows } from "./ads";

const query = z.string().trim().min(1).max(400);
const search = z.strictObject({ query });
const handle = z.string().regex(/^[\w.-]{1,60}$/);
const profile = z.strictObject({
  platform: z.enum(["instagram", "tiktok"]),
  username: handle,
});
const video = z.strictObject({ video_id: z.string().regex(/^[\w-]{11}$/) });
const channel = z.strictObject({
  channel_id: z.string().regex(/^(UC[\w-]{22}|@[\w.-]{1,60})$/),
});
const text = (...values: unknown[]) =>
  values.find((v): v is string => typeof v === "string" && !!v.trim()) ?? "";

function items(output: unknown) {
  const payload = record(output).data ?? output;
  const obj = record(payload);
  const rows = [payload, obj.items, obj.results, obj.videos, obj.posts].find(
    Array.isArray,
  );
  const nested = [obj.profile, obj.video, obj.channel].find(
    (v) => v && typeof v === "object",
  );
  if (typeof payload === "string")
    return [{ text: payload } as Record<string, unknown>];
  return (
    rows ?? [
      obj.title || obj.transcript || obj.segments
        ? payload
        : (nested ?? payload),
    ]
  )
    .slice(0, 8)
    .map(record);
}

export async function searchWeb(
  config: ProviderConfig,
  signal: AbortSignal,
  input: unknown,
) {
  const { query } = search.parse(input);
  const output = await monid(config, signal).run("exa", "/search", {
    query,
    numResults: 6,
    contents: { text: { maxCharacters: 1200 } },
  });
  return items(output)
    .map((r) => ({
      url: text(r.url),
      title: text(r.title, r.url),
      excerpt: text(r.text, r.description, r.snippet),
      published: text(r.publishedDate) || null,
    }))
    .filter((r) => r.url);
}

// Free social endpoint names are fixed. Resolve provider-specific field names
// from the published schema without exposing arbitrary endpoint access to Eve.
async function social(
  config: ProviderConfig,
  signal: AbortSignal,
  path: string,
  value: string,
  keys: string[],
  url?: string,
) {
  const client = monid(config, signal);
  const endpoint = "/free/" + path;
  const props = await client.inspect(endpoint);
  const key =
    keys.find((k) => Object.hasOwn(props, k)) ??
    (url && Object.hasOwn(props, "url") ? "url" : undefined);
  if (!key) throw Error("Unsupported Monid input schema.");
  const output = await client.run("sft", endpoint, {
    [key]: key === "url" ? url : value,
    ...(props.limit ? { limit: 6 } : {}),
  });
  return items(output);
}

export async function youtubeMatches(
  config: ProviderConfig,
  signal: AbortSignal,
  query: string,
) {
  const rows = await social(config, signal, "youtube/search", query, [
    "query",
    "keyword",
  ]);
  return rows.map((r) => {
    const author = record(r.channel);
    const id = text(r.videoId, r.video_id, r.id);
    return {
      channel_id: text(r.channelId, r.channel_id, author.id, author.channelId),
      channel: text(r.channelName, r.channel, author.name, author.title),
      title: text(r.title),
      url: text(
        r.url,
        r.videoUrl,
        /^[\w-]{11}$/.test(id) ? "https://www.youtube.com/watch?v=" + id : "",
      ),
      excerpt: excerpt(r),
    };
  });
}
function excerpt(r: Record<string, unknown>) {
  const metrics = [
    "views",
    "likes",
    "comments",
    "followers",
    "subscribers",
    "viewCount",
    "subscriberCount",
    "followerCount",
    "score",
  ]
    .filter((k) => typeof r[k] === "number")
    .map((k) => k + " " + r[k]);
  return [
    text(
      r.text,
      r.description,
      r.caption,
      r.bio,
      r.biography,
      r.selftext,
      r.body,
      r.title,
    ),
    ...metrics,
  ]
    .filter(Boolean)
    .join(" · ");
}
export async function youtubeChannel(
  config: ProviderConfig,
  signal: AbortSignal,
  id: string,
) {
  const url =
    "https://www.youtube.com/" + (id.startsWith("@") ? id : "channel/" + id);
  const [r] = await social(
    config,
    signal,
    "youtube/channel",
    id,
    id.startsWith("@")
      ? ["handle", "username", "channel"]
      : ["channelId", "channel_id", "id", "channel"],
    url,
  );
  if (!r) throw Error("Channel unavailable.");
  return {
    canonical_url: text(r.url, r.channelUrl, url),
    handle: text(r.handle, r.username),
    title: text(r.name, r.title, r.channelName),
    excerpt: excerpt(r),
  };
}
export function monidResearch(config: ProviderConfig) {
  function tool<T extends z.ZodType>(
    group: ResearchGroup,
    name: string,
    description: string,
    schema: T,
    run: (v: z.output<T>, signal: AbortSignal) => Promise<ResearchResult>,
  ): ResearchTool {
    return {
      group,
      name,
      description: "Monid · " + description,
      inputSchema: nativeSchema(z.toJSONSchema(schema)),
      async run(input, signal) {
        return {
          ...(await run(schema.parse(input), signal)),
          provider: "monid/" + name,
        };
      },
    };
  }
  return [
    tool(
      "web",
      "monid_search",
      "Search the public web with Exa for cited facts and official contacts.",
      search,
      async (input, s) => ({ rows: await searchWeb(config, s, input) }),
    ),
    tool(
      "youtube",
      "youtube_search",
      "Search YouTube videos and identify channels.",
      search,
      async ({ query }, s) => ({
        rows: (await youtubeMatches(config, s, query)).map((r) => ({
          ...r,
          excerpt: [r.channel, r.channel_id, r.excerpt].join(" "),
        })),
      }),
    ),
    tool(
      "youtube",
      "youtube_channel",
      "Read a YouTube channel by UC ID or @handle.",
      channel,
      async ({ channel_id }, s) => {
        const r = await youtubeChannel(config, s, channel_id);
        return {
          rows: [{ url: r.canonical_url, title: r.title, excerpt: r.excerpt }],
        };
      },
    ),
    ...["video", "transcript"].map((action) =>
      tool(
        "youtube",
        "youtube_" + action,
        "Read YouTube " + action + " by video ID.",
        video,
        async ({ video_id }, s) => {
          const url = "https://www.youtube.com/watch?v=" + video_id;
          const rows = await social(
            config,
            s,
            "youtube/" + action,
            video_id,
            ["videoId", "video_id", "id"],
            url,
          );
          return {
            rows: rows.map((r) => ({
              url,
              title: text(r.title, video_id),
              excerpt: text(
                r.transcript,
                r.fullText,
                Array.isArray(r.segments)
                  ? r.segments
                      .map((v) => text(record(v).text))
                      .join(" ")
                      .slice(0, 3500)
                  : "",
                excerpt(r),
              ),
            })),
          };
        },
      ),
    ),
    ...["profile", "profile_posts"].map((action) =>
      tool(
        "social",
        "social_" + action,
        "Read Instagram or TikTok " +
          action.replace("_", " ") +
          " by username without @.",
        profile,
        async ({ platform, username }, s) => {
          const url =
            platform === "instagram"
              ? "https://www.instagram.com/" + username + "/"
              : "https://www.tiktok.com/@" + username;
          const suffix =
            action === "profile"
              ? "profile"
              : platform === "instagram"
                ? "posts"
                : "videos";
          const rows = await social(
            config,
            s,
            platform + "/" + suffix,
            username,
            ["username", "handle", "uniqueId"],
            url,
          );
          return {
            rows: rows.map((r) => ({
              url: text(r.postUrl, r.videoUrl, r.permalink, r.url, url),
              title: text(r.title, r.name, username),
              excerpt: excerpt(r),
            })),
          };
        },
      ),
    ),
    tool(
      "social",
      "social_post",
      "Read a public TikTok video by numeric ID.",
      z.strictObject({ video_id: z.string().regex(/^\d{10,24}$/) }),
      async ({ video_id }, s) => {
        const rows = await social(
          config,
          s,
          "tiktok/video",
          video_id,
          ["videoId", "video_id", "id"],
          "https://www.tiktok.com/video/" + video_id,
        );
        return {
          rows: rows.map((r) => ({
            url: text(r.videoUrl, r.url),
            title: text(r.title, r.caption, video_id),
            excerpt: excerpt(r),
          })),
        };
      },
    ),
    tool(
      "reddit",
      "reddit",
      "Search public Reddit posts.",
      search,
      async ({ query }, s) => {
        const rows = await social(config, s, "reddit/search", query, [
          "query",
          "keyword",
          "q",
        ]);
        return {
          rows: rows.map((r) => {
            const url = text(r.permalink, r.url);
            return {
              url: url.startsWith("/r/") ? "https://www.reddit.com" + url : url,
              title: text(r.title),
              excerpt: excerpt(r),
            };
          }),
        };
      },
    ),
    tool(
      "ads",
      "search_facebook_ads",
      "Sample active Meta ads by keyword. Verify advertiser identity. Paid per result.",
      adSearch,
      (v, s) => adRows(config, v, s),
    ),
  ];
}
