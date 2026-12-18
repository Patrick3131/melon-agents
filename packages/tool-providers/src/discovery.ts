import {
  askWeb,
  getYoutubeChannel,
  searchYoutube,
} from "@melonlabs/melon-data";
import {
  searchWeb,
  youtubeMatches,
  youtubeChannel,
} from "./providers/monid/research";
import { providerConfig, serviceOrigin } from "./config";

/** Only typed public identifiers reach Discovery. No prompts, private case data or arbitrary endpoints. */
export function discovery(signal: AbortSignal, config = providerConfig()) {
  const options = () => ({
    env: {
      DISCOVERY_BASE_URL: serviceOrigin(
        config.discoveryUrl ?? "",
        "DISCOVERY_BASE_URL",
      ),
    },
    signal,
  });
  return {
    async web(query: string) {
      if (config.webProvider === "monid") {
        const rows = await searchWeb(config, signal, { query });
        return {
          answer: rows.map((r) => r.excerpt + " " + r.url).join("\n"),
          sources: rows.map(({ title, url }) => ({ title, url })),
        };
      }
      if (config.webProvider !== "melon-data")
        throw Error("Unknown web provider");
      return askWeb({ query, max_sources: 6, timeout_ms: 60000 }, options());
    },
    async videos(query: string, region: string) {
      if (config.socialProvider === "monid")
        return { results: await youtubeMatches(config, signal, query) };
      if (config.socialProvider !== "melon-data")
        throw Error("Unknown social provider");
      return searchYoutube({ query, region, max_results: 6 }, options());
    },
    async channel(url: string) {
      if (config.socialProvider === "monid")
        return {
          channel: await youtubeChannel(
            config,
            signal,
            new URL(url).pathname.split("/").at(-1)!,
          ),
          about: null,
          videos: [],
        };
      if (config.socialProvider !== "melon-data")
        throw Error("Unknown social provider");
      return getYoutubeChannel({ url }, options());
    },
  };
}
export { searchAdPage } from "./providers/melon-data/ad-library";
