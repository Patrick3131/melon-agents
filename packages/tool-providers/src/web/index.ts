import { z } from "zod";
import { providerConfig, type ProviderConfig } from "../config";
import { captureMelonPage } from "../providers/melon-data/capture";
import {
  captureFirecrawlPage,
  withFirecrawlTools,
} from "../providers/firecrawl/web";
import { scopedMelonWebTools } from "../providers/melon-data/web";
import type { BrowserVerification, NativeWebTool } from "./types";

export type {
  BrowserOptions,
  BrowserPage,
  BrowserVerification,
  NativeWebTool,
} from "./types";
export { observedFinalUrl } from "./landing";

const inspectInput = z.strictObject({
  url: z.url({ protocol: /^https?$/ }),
  screenshot: z.boolean().optional(),
});

export async function withWebTools<T>(
  scope: string,
  run: (tools: NativeWebTool[], forTarget?: (id: string) => NativeWebTool[]) => Promise<T>,
  config = providerConfig(),
  signal?: AbortSignal,
): Promise<T> {
  const selected = (tools: NativeWebTool[], capture?: BrowserVerification) => {
    if (!capture) return run(tools);
    const available = [...tools];
    available.push(
      {
        name: "inspect_page",
        description:
          "Visit a public page and read its rendered text, HTTP status, final URL and freshness. Set screenshot to capture an image from this visit.",
        inputSchema: z.toJSONSchema(inspectInput),
        execute(input) {
          const { url, screenshot } = inspectInput.parse(input);
          return capture(url, { screenshot, signal });
        },
      },
    );
    return run(available, config.webProvider === "melon-data" ? id => [
      ...scopedMelonWebTools(config,scope+"/"+id,signal), available.at(-1)!,
    ] : undefined);
  };
  if (config.webProvider === "melon-data")
    return selected(
      scopedMelonWebTools(config, scope, signal),
      browserVerification(config),
    );
  if (config.webProvider === "firecrawl")
    return config.firecrawlKey
      ? withFirecrawlTools(config.firecrawlKey, selected, signal)
      : run([]);
  throw new Error("Set WEB_TOOLS_PROVIDER to melon-data or firecrawl.");
}

export function browserVerification(
  config: ProviderConfig = providerConfig(),
): BrowserVerification | undefined {
  switch (config.webProvider) {
    case "melon-data":
      if (config.crawlUrl)
        return (url, options) => captureMelonPage(url, config, options);
      return undefined;
    case "firecrawl":
      if (config.firecrawlKey)
        return (url, options) => captureFirecrawlPage(url, config, options);
      return undefined;
    default:
      throw new Error("Set WEB_TOOLS_PROVIDER to melon-data or firecrawl.");
  }
}
export { accessBarrier } from "./access";
