import { z } from "zod";

const captureReceipt = z.object({ finalUrl: z.string() });
const crawlReceipt = z.object({
  evidence: z.object({
    pages: z.array(z.object({ url: z.string(), finalUrl: z.string() })),
  }),
});
const scrapeReceipt = z.object({
  metadata: z.object({ sourceURL: z.string().nullish(), url: z.string() }),
});

function httpUrl(raw: unknown) {
  const url = typeof raw === "string" ? URL.parse(raw) : null;
  return url &&
    ["https:", "http:"].includes(url.protocol) &&
    !url.username &&
    !url.password
    ? url.href
    : null;
}

/** Match the requested ad destination to a provider receipt, including in multi-URL crawls. */
export function observedFinalUrl(
  toolName: string,
  input: Record<string, unknown>,
  result: unknown,
  requestedUrl: string,
): string | null {
  const requested = httpUrl(requestedUrl);
  if (!requested) return null;
  if (
    toolName === "crawl" &&
    Array.isArray(input.urls) &&
    input.urls.some((url) => httpUrl(url) === requested)
  ) {
    const receipt = crawlReceipt.safeParse(result);
    const page = receipt.data?.evidence.pages.find(
      (entry) => httpUrl(entry.url) === requested,
    );
    return httpUrl(page?.finalUrl);
  }
  if (requested !== httpUrl(input.url)) return null;
  if (toolName === "inspect_page")
    return httpUrl(captureReceipt.safeParse(result).data?.finalUrl);
  if (toolName === "firecrawl_scrape") {
    const meta = scrapeReceipt.safeParse(result).data?.metadata;
    if (meta?.sourceURL && httpUrl(meta.sourceURL) !== requested) return null;
    return httpUrl(meta?.url);
  }
  // Saved text ranges, searches and links provide no navigation receipt.
  return null;
}
