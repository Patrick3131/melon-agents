import { providerConfig, type ProviderConfig } from "../config";
import { adDefinition, lookup } from "../providers/monid/ads";
import { melonAdDefinition } from "../providers/melon-data/ad-library";
import { melonLookupTool } from "../providers/melon-data/meta-destinations";
import { observeAdCalls } from "./observations";
import {
  AdDiscoveryError,
  type AdDiscovery,
  type AdLookupOptions,
  type ModelAdTool,
} from "./types";
export {
  AdDiscoveryError,
  type AdDiscovery,
  type AdLookupOptions,
  type AdLookupPage,
  type AdCreative,
  type AdCreativePart,
  type DiscoveredDestination,
  type ModelAdTool,
} from "./types";

/** Give the assessor the selected provider's real tools for the duration of a run.
 * Every execution goes to the same provider adapter as the public Eve tool. */
export async function withMetaAdsLookup<T>(
  domain: string,
  run: (tools: ModelAdTool[]) => Promise<T>,
  options: AdLookupOptions = {},
  config: ProviderConfig = providerConfig(),
  request: typeof fetch = fetch,
): Promise<{ assessment: T; discovery: AdDiscovery }> {
  const provider = config.adProvider;
  if (provider !== "melon-data" && provider !== "monid")
    throw new AdDiscoveryError(
      "not_configured",
      "Set AD_LIBRARY_PROVIDER to melon-data or monid.",
    );
  const use = (tools: ModelAdTool<unknown>[]) =>
    observeAdCalls(provider, domain, tools, run, options.signal);
  return provider === "melon-data"
    ? use([melonLookupTool(config, request, options.signal)])
    : use([lookup(config, domain, options.signal, request)]);
}

export async function adLibraryToolSchemas(signal: AbortSignal, config = providerConfig()) {
  signal.throwIfAborted();
  if (config.adProvider === "melon-data") return [melonAdDefinition];
  if (config.adProvider === "monid")
    return [adDefinition];
  throw new Error("Unknown ad-library provider.");
}

type InventoryOptions = {
  country?: string;
  resolveAdvertiser?: (candidates: unknown) => Promise<string | undefined>;
  wait?: (ms: number) => Promise<void>;
};

function fields(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

// Read the inventory through the same provider adapters used for model follow-ups.
// Each continuation depends on its predecessor; only destination reviews fan out.
export async function collectActiveAds(domain: string,
  reportPage: (page: number, status: string, retry?: { attempt: number; delayMs: number }) => Promise<void>,
  lookup = withMetaAdsLookup,
  options: InventoryOptions = {},
): Promise<AdDiscovery> {
  const country = options.country ?? "US";
  const { assessment: stop, discovery } = await lookup(domain, async tools => {
    const melon = tools.find(t => t.name === "ad_library");
    const tool = melon ?? tools.find(t => t.name === "search_facebook_ads");
    if (!tool) throw new AdDiscoveryError("not_configured", "The provider has no Meta advertiser search.");
    let input: Record<string, unknown> = melon
      ? { platform: "meta", domain, active_only: true, country, max_ads: 50 }
      : { query: domain, country };
    const seen = new Set<string>();
    for (;;) {
      const key = JSON.stringify(Object.entries(input).sort(([a],[b]) => a.localeCompare(b)));
      if (seen.has(key)) return "Provider repeated a continuation.";
      seen.add(key);
      await reportPage(seen.size, "started");
      let value = await tool.execute(input);
      // Retry the current cursor only. Keep earlier receipts in this lookup.
      for (let attempt = 1; attempt <= 2; attempt++) {
        const error = fields(fields(value).error);
        if (!["rate_limited", "provider_unavailable"].includes(String(error.code))) break;
        const details = fields(error.details);
        if (error.retryable === false || details.retry_same_cursor === false) break;
        const delayMs = Math.max(1000 * 2 ** (attempt - 1), Number(details.retry_after_ms ?? 0));
        // Never shorten the provider's cooldown to fit a short inline retry.
        if (!Number.isFinite(delayMs) || delayMs > 10000) break;
        await reportPage(seen.size, "retry", { attempt, delayMs });
        if (options.wait) await options.wait(delayMs);
        else await new Promise(resolve => setTimeout(resolve, delayMs));
        await reportPage(seen.size, "retrying", { attempt, delayMs });
        value = await tool.execute(input);
      }
      if (!value || typeof value !== "object" || Array.isArray(value)) {
        await reportPage(seen.size, "failed");
        return "Provider returned an unreadable inventory page.";
      }
      if (value.error) {
        const error = value.error;
        const details = fields(fields(error).details);
        if (melon && seen.size === 1 && fields(error).code === "ambiguous") {
          const selected = await options.resolveAdvertiser?.(details.candidates);
          if (selected && Array.isArray(details.candidates) && details.candidates.some(c => fields(c).page_id === selected)) {
            input = { platform: "meta", page_id: selected, active_only: true, country, max_ads: 50 };
            await reportPage(seen.size, "resolved");
            continue;
          }
        }
        await reportPage(seen.size, "failed");
        if (typeof error === "object" && !Array.isArray(error) && typeof error.message === "string") {
          if (error.code === "authentication" || error.code === "not_configured" || (seen.size === 1 && (error.code === "ambiguous" || error.code === "not_found")))
            throw new AdDiscoveryError(error.code, error.message, melon ? "melon-data" : "monid");
          return error.message;
        }
        return "Provider could not read the inventory page.";
      }
      await reportPage(seen.size, "completed");
      if (!melon) return;
      const next = value.next_request ?? value.resolved_page_request;
      if (!next || typeof next !== "object" || Array.isArray(next)) return;
      if ("country" in next && next.country !== country)
        return "Provider returned a continuation for a different ad country.";
      input = { ...next, country };
    }
  });
  if (stop || discovery.coverage.partial || discovery.coverage.complete !== true || discovery.coverage.truncated) {
    discovery.coverage.partial = true;
    discovery.coverage.complete = false;
    const reason = stop || "Provider did not confirm complete inventory.";
    if (!discovery.coverage.reasons.includes(reason)) discovery.coverage.reasons.push(reason);
  }
  return discovery;
}
