import { productPath, shopifyPage } from "../../web/shopify";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { executeCrawl, executeCrawlRead } from "@melonlabs/melon-data";
import { z } from "zod";
import type { ProviderConfig } from "../../config";
import {
  boundedBody,
  screenshotBytes,
  type BrowserOptions,
  type BrowserPage,
} from "../../web/types";
import { crawlConfig } from "./crawl";
import { assertPublicWebUrl } from "../../web/public-url";

const screenshotResponse = z.object({
  success: z.boolean(),
  results: z
    .array(
      z.looseObject({
        url: z.string(),
        redirected_url: z.string().nullish(),
        success: z.boolean(),
        screenshot: z.string().nullish(),
      }),
    )
    .length(1),
});
const readRanges = z.object({
  ranges: z.array(z.object({ text: z.string() })),
  nextCall: z
    .object({
      charOffset: z.number(),
      revision: z.string(),
      viewId: z.string(),
    })
    .nullish(),
});

async function readPageText(path: string, cwd: string, signal?: AbortSignal) {
  const chunks: string[] = [];
  let next:
    | { charOffset: number; revision: string; viewId: string }
    | undefined;
  for (;;) {
    const read = await executeCrawlRead(
      { path, mode: "chunks", maxChars: 8192, ...next },
      { cwd, outputRoot: cwd, signal },
    );
    const { ranges, nextCall } = readRanges.parse(read.details);
    for (const range of ranges) chunks.push(range.text);
    if (!nextCall) return chunks.join("");
    if (nextCall.charOffset <= (next?.charOffset ?? 0))
      throw new Error("The crawl reader did not advance.");
    next = nextCall;
  }
}

export async function captureMelonPage(
  url: string,
  config: ProviderConfig,
  options: BrowserOptions = {},
): Promise<BrowserPage> {
  await assertPublicWebUrl(url);
  // The standard SDK transport returns Crawl4AI's cache receipt for this navigation.
  const settings = crawlConfig(config, false);
  const cwd = await mkdtemp(join(tmpdir(), "melon-audit-crawl-"));
  let screenshot: string | undefined;
  let screenshotFinalUrl: string | null = null;
  // SDK 0.1.0 does not expose the screenshot flag. Its acquire hook lets us keep the
  // image and the page evidence from a single response and run normal SDK extraction.
  const acquireWithScreenshot = async (signal: AbortSignal) => {
    const response = await fetch(new URL("/crawl", settings.baseUrl), {
      method: "POST",
      redirect: "error",
      signal,
      headers: {
        "content-type": "application/json",
        ...(settings.apiToken && {
          Authorization: `Bearer ${settings.apiToken}`,
        }),
      },
      body: JSON.stringify({
        urls: [url],
        crawler_config: {
          type: "CrawlerRunConfig",
          params: {
            cache_mode: { type: "CacheMode", params: "bypass" },
            screenshot: true,
            force_viewport_screenshot: true,
          },
        },
      }),
    });
    const data = screenshotResponse.parse(
      JSON.parse((await boundedBody(response, 22_000_000)).toString("utf8")),
    );
    const [page] = data.results;
    if (new URL(page.url).href !== new URL(url).href)
      throw new Error("Melon Data returned a different requested URL.");
    screenshot = screenshotBytes(page.screenshot ?? undefined);
    screenshotFinalUrl = page.redirected_url || null;
    delete page.screenshot;
    return data;
  };
  try {
    const result = await executeCrawl(
      { urls: [url], bypassCache: true, returnMode: "files", save: true },
      settings,
      {
        cwd,
        signal: options.signal,
        ...(options.screenshot && { acquire: acquireWithScreenshot }),
      },
    );
    const [row] = result.details.results;
    const [evidence] = result.details.evidence.pages;
    if (!row || !evidence || new URL(evidence.url).href !== new URL(url).href)
      throw new Error("Melon Data did not return this destination.");
    const text = row.filePath
      ? await readPageText(row.filePath, cwd, options.signal)
      : "";
    const finalUrl = options.screenshot
      ? screenshotFinalUrl
      : evidence.finalUrl;
    if (finalUrl && finalUrl !== url) await assertPublicWebUrl(finalUrl);
    const raw = result.details.savedFiles?.[0]?.rawHtmlPath;
    const shopify = raw && finalUrl && productPath(finalUrl)
      ? await readFile(raw, "utf8").then(html => shopifyPage(html, finalUrl)).catch(() => undefined)
      : undefined;
    return {
      provider: "melon-data",
      ...(shopify && { shopify }),
      statusCode: evidence.statusCode,
      finalUrl,
      title: row.title ?? "",
      text,
      navigationSucceeded: row.success,
      fresh:
        evidence.cacheStatus === "miss" || evidence.cacheStatus === "bypass",
      ...(screenshot && { screenshot }),
    };
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}
