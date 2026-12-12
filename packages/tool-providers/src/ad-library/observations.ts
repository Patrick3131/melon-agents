import type { AdLibraryResult } from "@melonlabs/melon-data";
import type { AdProvider } from "../config";
import { metaToolName } from "../providers/adyntel/connection";
import { adyntelAdPage } from "../providers/adyntel/meta-destinations";
import { melonAdPage } from "../providers/melon-data/meta-destinations";
import { destinationSample, type AdPage } from "./coverage";
import {
  AdDiscoveryError,
  type AdDiscovery,
  type AdJson,
  type AdLookupPage,
  type ModelAdTool,
} from "./types";

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function interpret(
  provider: AdProvider,
  tool: string,
  input: Record<string, unknown>,
  value: unknown,
) {
  const raw = record(value);
  let page: AdPage | undefined;
  let next: Record<string, unknown> | undefined;
  let restart: Record<string, unknown> | undefined;
  const response = provider === "melon-data" ? record(raw.response) : raw;
  if (provider === "melon-data") {
    if (response.provider === "meta_ad_library")
      page = melonAdPage(response as unknown as AdLibraryResult);
    if (raw.next_request) next = record(raw.next_request);
    if (raw.resolved_page_request) restart = record(raw.resolved_page_request);
  } else {
    if (tool === metaToolName || tool === "search_facebook_ads_by_keyword")
      page = adyntelAdPage(value);
    if (typeof raw.continuation_token === "string" && raw.continuation_token)
      next = { ...input, continuation_token: raw.continuation_token };
  }
  const receiptId =
    page?.receiptId ??
    (typeof response.id === "string" ? response.id : undefined);
  const adsReturned =
    page?.ads.length ??
    (Array.isArray(response.ads) ? response.ads.length : undefined);
  const entry: AdLookupPage = {
    tool,
    input,
    status: page?.partial || raw.status === "partial" ? "partial" : "ok",
    ...(receiptId && { receiptId }),
    ...(adsReturned !== undefined && { adsReturned }),
    ...(next && { nextRequest: next }),
    ...(restart && { restartRequest: restart }),
  };
  return { page, entry };
}

// An earlier page with a known continuation is accounted for when that exact
// continuation is read. Other queries retain their own completion state.
function requestKey(tool: string, args: Record<string, unknown>) {
  return JSON.stringify([
    tool,
    Object.entries(args).sort(([a], [b]) => a.localeCompare(b)),
  ]);
}

interface PageObservation {
  entry: AdLookupPage;
  page?: AdPage;
}

function assemble(
  provider: AdProvider,
  domain: string,
  observations: PageObservation[],
): AdDiscovery {
  let resolvedPage = false;
  const completedRequests = new Set<string>();
  const reasons = new Set<string>();
  const completeness: (boolean | null)[] = [];
  let partial = false;
  let truncated = false;
  for (const { entry, page } of observations.toReversed()) {
    const key = requestKey(entry.tool, entry.input);
    if (entry.status === "error") {
      if (!completedRequests.has(key) && !(entry.errorCode === "ambiguous" && resolvedPage)) {
        reasons.add(entry.reason!);
        partial = true;
      }
      continue;
    }
    const continuation = entry.nextRequest ?? entry.restartRequest;
    const continued =
      !!continuation &&
      completedRequests.has(requestKey(entry.tool, continuation));
    if (!page) continue;
    completedRequests.add(key);
    if (provider === "melon-data" && entry.input.page_id) resolvedPage = true;
    partial ||= page.partial;
    if (!continued) {
      completeness.push(page.complete);
      truncated ||= page.truncated;
    }
    for (const reason of page.reasons) {
      if (
        continued &&
        ["ad_cap", "page_cap", "additional_pages"].includes(reason)
      )
        continue;
      reasons.add(reason);
      if (reason === "creative_truncated") truncated = true;
    }
  }
  const pages = observations.flatMap((o) => (o.page ? [o.page] : []));
  if (!pages.length) {
    reasons.add("No attributable Meta ad page was observed.");
    partial = true;
  }
  const ads = new Map<string, AdPage["ads"][number]>();
  let unidentified = 0;
  for (const page of pages) {
    for (const ad of page.ads) {
      // Preserve creative variants even when the vendor repeats an ad ID.
      const key = ad.id ? JSON.stringify(ad) : String(++unidentified);
      ads.set(key, ad);
    }
  }
  const complete = completeness.includes(false)
    ? false
    : completeness.length && completeness.every((x) => x === true)
      ? true
      : null;
  const result = destinationSample(provider, domain, {
    ads: [...ads.values()],
    complete,
    partial,
    truncated,
    reasons: [...reasons],
    receiptId: pages.findLast((p) => p.receiptId)?.receiptId,
  });
  const distinct = new Set(result.creatives?.map((ad) => ad.adId));
  result.coverage.adsReturned = distinct.size + unidentified;
  result.coverage.adsWithoutDestination =
    result.coverage.adsReturned -
    new Set(result.destinations.map((row) => row.adId)).size;
  result.pages = observations.map((o) => o.entry);
  return result;
}

export async function observeAdCalls<T>(
  provider: AdProvider,
  domain: string,
  tools: ModelAdTool<unknown>[],
  run: (tools: ModelAdTool[]) => Promise<T>,
  signal?: AbortSignal,
): Promise<{ assessment: T; discovery: AdDiscovery }> {
  const observations: PageObservation[] = [];
  const assessment = await run(
    tools.map((tool) => ({
      ...tool,
      execute: async (args: Record<string, unknown>): Promise<AdJson> => {
        const input = { ...args };
        delete input.api_key;
        delete input.email;
        const observation: PageObservation = {
          entry: { tool: tool.name, input, status: "ok" },
        };
        observations.push(observation);
        try {
          const value = await tool.execute(input);
          Object.assign(
            observation,
            interpret(provider, tool.name, input, value),
          );
          return JSON.parse(JSON.stringify(value ?? null)) as AdJson;
        } catch (error) {
          signal?.throwIfAborted();
          if (!(error instanceof AdDiscoveryError)) throw error;
          Object.assign(observation.entry, {
            status: "error",
            reason: error.message, errorCode: error.code,
          });
          return {
            status: "error",
            error: {
              code: error.code,
              message: error.message,
              ...(error.details && { details: error.details }),
              retryable: ["rate_limited", "provider_unavailable"].includes(
                error.code,
              ),
            },
          };
        }
      },
    })),
  );
  return { assessment, discovery: assemble(provider, domain, observations) };
}
