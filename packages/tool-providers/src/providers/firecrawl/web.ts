import { productPath, shopifyPage } from "../../web/shopify";
import { defineMcpClientConnection } from "eve/connections";
import type { CallToolResult, ListToolsResult, MCPClient } from "@ai-sdk/mcp";
import { z } from "zod";
import type { ProviderConfig } from "../../config";
import { readMcpResult, withMcpClient } from "../../mcp";
import { assertPublicWebUrl } from "../../web/public-url";
import {
  boundedBody,
  screenshotBytes,
  type BrowserOptions,
  type BrowserVerification,
  type BrowserPage,
  type NativeWebTool,
} from "../../web/types";

const endpoint = "https://mcp.firecrawl.dev/v2/mcp";
const headers = (key: string) => ({ Authorization: `Bearer ${key}` });
const webToolNames = [
  "firecrawl_search",
  "firecrawl_scrape",
  "firecrawl_map",
  "firecrawl_crawl",
  "firecrawl_check_crawl_status",
];

export function firecrawlConnection(config: ProviderConfig) {
  const key = config.firecrawlKey;
  if (!key) return undefined;
  return defineMcpClientConnection({
    url: endpoint,
    description: "Firecrawl web search and page acquisition.",
    headers: () => headers(key),
    tools: { allow: webToolNames },
  });
}

async function listFirecrawlTools(client: MCPClient, signal?: AbortSignal) {
  const tools: ListToolsResult["tools"] = [];
  let cursor: string | undefined;
  do {
    const page = await client.listTools({
      params: { cursor },
      options: { signal },
    });
    tools.push(
      ...page.tools.filter((entry) => webToolNames.includes(entry.name)),
    );
    cursor = page.nextCursor;
  } while (cursor && tools.length < webToolNames.length);
  return tools;
}

export async function withFirecrawlTools<T>(
  key: string,
  run: (tools: NativeWebTool[], capture?: BrowserVerification) => Promise<T>,
  signal?: AbortSignal,
) {
  return withMcpClient(
    { type: "http", url: endpoint, headers: headers(key) },
    async (client) => {
      const definitions = await listFirecrawlTools(client, signal);
      const scrape = definitions.find(
        (definition) => definition.name === "firecrawl_scrape",
      );
      const capture: BrowserVerification | undefined = scrape?.inputSchema
        .properties?.maxAge
        ? (url, options) => captureWithClient(client, url, options)
        : undefined;
      return run(
        definitions.map((definition) => ({
          name: definition.name,
          description: definition.description ?? definition.name,
          inputSchema: definition.inputSchema,
          async execute(input) {
            if (typeof input.url === "string")
              await assertPublicWebUrl(input.url);
            const result = await client.callTool({
              name: definition.name,
              arguments: input,
              options: { signal },
            });
            return readMcpResult(result);
          },
        })),
        capture,
      );
    },
    signal,
  );
}

const scrapeDocument = z.object({
  rawHtml: z.string().nullish(),
  markdown: z.string().nullish(),
  screenshot: z.string().nullish(),
  metadata: z.object({
    sourceURL: z.string().nullish(),
    url: z.string().nullish(),
    title: z.string().nullish(),
    statusCode: z.number().int().min(100).max(599).nullish(),
    error: z.string().nullish(),
    cacheState: z.string().nullish(),
    cachedAt: z.string().nullish(),
  }),
});

async function firecrawlScreenshot(
  result: CallToolResult,
  location: string | null | undefined,
  signal: AbortSignal,
) {
  for (const part of Array.isArray(result.content) ? result.content : []) {
    if (
      part?.type === "image" &&
      ["image/png", "image/jpeg"].includes(part.mimeType)
    )
      return screenshotBytes(part.data);
  }
  if (!location) return;
  const inline = /^data:image\/(?:png|jpeg);base64,/i.exec(location);
  if (inline) return screenshotBytes(location.slice(inline[0].length));
  const url = URL.parse(location);
  if (
    !url ||
    url.origin !== "https://storage.googleapis.com" ||
    url.username ||
    url.password ||
    !url.pathname.startsWith("/firecrawl-scrape-media/")
  )
    return;
  try {
    const response = await fetch(url, { signal, redirect: "error" });
    const mime = response.headers.get("content-type")?.split(";")[0].trim();
    if (mime !== "image/png" && mime !== "image/jpeg") {
      await response.body?.cancel();
      return;
    }
    return screenshotBytes(
      (await boundedBody(response, 9_000_000)).toString("base64"),
    );
  } catch {
    signal.throwIfAborted();
    // Keep the observed status and page text even when the hosted artifact expires.
    return undefined;
  }
}

// Interpret the native result of a scrape requested with maxAge: 0. Firecrawl
// omits cacheState when cache lookup is disabled; a reported hit overrides it.
export async function firecrawlObservation(
  url: string,
  result: CallToolResult,
  requestedScreenshot: boolean,
  signal: AbortSignal,
): Promise<BrowserPage> {
  const doc = scrapeDocument.parse(readMcpResult(result));
  const meta = doc.metadata;
  if (meta.sourceURL && new URL(meta.sourceURL).href !== new URL(url).href)
    throw new Error("Firecrawl returned a different requested URL.");
  if (meta.url && meta.url !== url) await assertPublicWebUrl(meta.url);
  const screenshot = requestedScreenshot
    ? await firecrawlScreenshot(result, doc.screenshot, signal)
    : undefined;
  const shopify = doc.rawHtml && meta.url && shopifyPage(doc.rawHtml, meta.url);
  return {
    provider: "firecrawl",
    ...(shopify && { shopify }),
    statusCode: meta.statusCode ?? null,
    finalUrl: meta.url ?? null,
    title: meta.title ?? "",
    text: doc.markdown ?? "",
    navigationSucceeded: !!meta.statusCode && !meta.error,
    fresh:
      !meta.cachedAt &&
      (meta.cacheState == null ||
        meta.cacheState === "miss" ||
        meta.cacheState === "bypass"),
    ...(screenshot && { screenshot }),
  };
}

async function captureWithClient(
  client: MCPClient,
  url: string,
  options: BrowserOptions = {},
) {
  await assertPublicWebUrl(url);
  const timeout = AbortSignal.timeout(70_000);
  const signal = options.signal
    ? AbortSignal.any([options.signal, timeout])
    : timeout;
  const result = await client.callTool({
    name: "firecrawl_scrape",
    arguments: {
      url,
      formats: ["markdown", ...(productPath(url) ? ["rawHtml"] : []), ...(options.screenshot ? ["screenshot"] : [])],
      maxAge: 0,
      onlyMainContent: false,
    },
    options: { signal },
  });
  return firecrawlObservation(url, result, !!options.screenshot, signal);
}

export async function captureFirecrawlPage(
  url: string,
  config: ProviderConfig,
  options: BrowserOptions = {},
) {
  if (!config.firecrawlKey)
    throw new Error("Set FIRECRAWL_API_KEY to use Firecrawl.");
  return withFirecrawlTools(
    config.firecrawlKey,
    async (_, capture) => {
      if (!capture)
        throw new Error(
          "The Firecrawl scrape tool does not support a fresh acquisition.",
        );
      return capture(url, options);
    },
    options.signal,
  );
}
