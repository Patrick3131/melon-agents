import { isAssessment } from "@melon/agent-runtime";
import { discover_identity } from "../../contracts";
import { defineDynamic, defineTool } from "eve/tools";

import { discovery } from "@melon/tool-providers/discovery";

const action = defineTool({
  ...discover_identity,
  async execute({ name, kind, market }, ctx) {
    const api = discovery(AbortSignal.any([ctx.abortSignal, AbortSignal.timeout(85000)]));
    const [web, youtube] = await Promise.allSettled([
      api.web(
        name +
          " " +
          (market ?? "") +
          " " +
          kind +
          " official website, canonical YouTube channel, Instagram and TikTok profiles. Cite primary URLs. Identify namesakes or uncertainty.",
      ),
      api.videos(name, market ?? "US"),
    ]);
    const results = youtube.status === "fulfilled" ? youtube.value.results : [];
    const ids = [...new Set(results.map((r) => r.channel_id).filter(Boolean))].slice(0, 3);
    const channels = await Promise.all(
      ids.map(async (id) => {
        const url = "https://www.youtube.com/channel/" + id;
        const match = results.find((v) => v.channel_id === id);
        try {
          const { channel, about, videos } = await api.channel(url);
          return {
            id,
            url: channel.canonical_url,
            handle: channel.handle,
            name: channel.title,
            links: about?.links.slice(0, 5),
            recent: videos.slice(0, 4).map((v) => v.title),
          };
        } catch {
          return { id, url, name: match?.channel, example: match?.url };
        }
      }),
    );
    return {
      channels,
      web:
        web.status === "fulfilled"
          ? {
              summary: web.value.answer.slice(0, 2200),
              sources: web.value.sources,
            }
          : "Unavailable",
      note: "Public matches only. Verify identity before attribution.",
    };
  },
});

export default defineDynamic((ctx) => (isAssessment(ctx.session) ? null : action));
