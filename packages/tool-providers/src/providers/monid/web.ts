import { productPath, shopifyPage } from "../../web/shopify";
import { z } from "zod";
import type { ProviderConfig } from "../../config";
import { assertPublicWebUrl } from "../../web/public-url";
import {
  boundedBody,
  screenshotBytes,
  type BrowserOptions,
  type BrowserPage,
} from "../../web/types";

import { monid, record } from "./client";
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
  location: string | null | undefined,
  signal: AbortSignal,
) {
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
export async function monidObservation(
  url: string,
  result: unknown,
  requestedScreenshot: boolean,
  signal: AbortSignal,
): Promise<BrowserPage> {
  const doc = scrapeDocument.parse(record(result).data ?? result);
  const meta = doc.metadata;
  if (meta.sourceURL && new URL(meta.sourceURL).href !== new URL(url).href)
    throw new Error("Firecrawl returned a different requested URL.");
  if (meta.url && meta.url !== url) await assertPublicWebUrl(meta.url);
  const screenshot = requestedScreenshot
    ? await firecrawlScreenshot(doc.screenshot, signal)
    : undefined;
  const shopify = doc.rawHtml && meta.url && shopifyPage(doc.rawHtml, meta.url);
  return {
    provider: "monid",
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

export async function captureMonidPage(
  url: string,
  config: ProviderConfig,
  options: BrowserOptions = {},
) {
  await assertPublicWebUrl(url);
  const signal = options.signal ?? AbortSignal.timeout(75000);
  const result = await monid(config, signal).run("firecrawl", "/scrape", {
    url,
    formats: [
      "markdown",
      ...(productPath(url) ? ["rawHtml"] : []),
      ...(options.screenshot ? ["screenshot"] : []),
    ],
    maxAge: 0,
    onlyMainContent: false,
  });
  return monidObservation(url, result, !!options.screenshot, signal);
}
