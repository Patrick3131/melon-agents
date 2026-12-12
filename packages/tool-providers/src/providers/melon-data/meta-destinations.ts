import {
  AdLibraryClientError,
  type AdLibraryResult,
  type AdLibrarySearchParams,
} from "@melonlabs/melon-data";
import {
  AdDiscoveryError,
  type AdCreativePart,
  type ModelAdTool,
  type AdJson,
} from "../../ad-library/types";
import type { AdPage } from "../../ad-library/coverage";
import { serviceOrigin, type ProviderConfig } from "../../config";
import { callMelonAdLibrary, melonAdDefinition } from "./ad-library";

function creative(ad: {
  headline?: unknown;
  body?: unknown;
  description?: unknown;
  caption?: unknown;
  cta?: unknown;
  cta_type?: unknown;
  landing_url?: unknown;
  offer?: unknown;
}): AdCreativePart {
  const fields: Record<string, unknown> = {
    headline: ad.headline,
    body: ad.body,
    description: ad.description,
    caption: ad.caption,
    cta: ad.cta,
    ctaType: ad.cta_type,
    landingUrl: ad.landing_url,
  };
  return {
    ...Object.fromEntries(
      Object.entries(fields).filter(([, value]) => typeof value === "string"),
    ),
    ...(ad.offer !== undefined && {
      offer: ad.offer as AdCreativePart["offer"],
    }),
  };
}

export function melonDiscoveryError(error: unknown) {
  const e = error instanceof AdLibraryClientError ? error : null;
  switch (e?.code) {
    case "invalid_request":
      return new AdDiscoveryError(
        "invalid_input",
        "Melon Data rejected this advertiser selector. Check the native selector and retry.",
        "melon-data",
      );
    case "ad_library_page_ambiguous":
      return new AdDiscoveryError(
        "ambiguous",
        "Multiple advertiser pages matched this domain. No single advertiser could be verified.",
        "melon-data",
      );
    case "ad_library_page_not_found":
    case "ad_library_ad_not_found":
      return new AdDiscoveryError(
        "not_found",
        "Melon Data could not resolve the advertiser. Check the advertiser domain.",
        "melon-data",
      );
    case "malformed":
      return new AdDiscoveryError(
        "invalid_response",
        "Melon Data returned an unrecognized ad response.",
        "melon-data",
      );
  }
  if (e?.status === 401 || e?.status === 403)
    return new AdDiscoveryError(
      "authentication",
      "Check Melon Data credentials and service access.",
      "melon-data",
    );
  if (
    e?.status === 429 ||
    e?.code === "ad_library_queue_full" ||
    e?.code === "ad_library_rate_limited"
  )
    return new AdDiscoveryError(
      "rate_limited",
      "Melon Data is at capacity. Retry later.",
      "melon-data",
    );
  return new AdDiscoveryError(
    "provider_unavailable",
    "Could not complete the Melon Data advertiser lookup. Check provider connectivity and retry.",
    "melon-data",
  );
}

export function melonLookupTool(
  config: ProviderConfig,
  request: typeof fetch,
  signal?: AbortSignal,
): ModelAdTool<unknown> {
  if (!config.discoveryUrl)
    throw new AdDiscoveryError(
      "not_configured",
      "Set DISCOVERY_BASE_URL to the reachable Melon Data Discovery origin, or select Adyntel.",
      "melon-data",
    );
  let origin: string;
  try {
    origin = serviceOrigin(config.discoveryUrl, "DISCOVERY_BASE_URL");
  } catch {
    throw new AdDiscoveryError(
      "not_configured",
      "Set DISCOVERY_BASE_URL to a complete HTTP(S) service origin.",
      "melon-data",
    );
  }
  return {
    ...melonAdDefinition,
    execute: async (input) => {
      try {
        return await callMelonAdLibrary(
          input as unknown as AdLibrarySearchParams,
          {
            env: { DISCOVERY_BASE_URL: origin },
            fetch: request,
            signal,
          },
        );
      } catch (error) {
        signal?.throwIfAborted();
        const failure = melonDiscoveryError(error);
        if (error instanceof AdLibraryClientError) {
          failure.details = JSON.parse(
            JSON.stringify({
              code: error.code,
              request_id: error.requestId,
              candidates: error.candidates,
              retry_with: error.retryWith,
              reason: error.reason,
              stage: error.stage,
              resolved_page_id: error.resolvedPageId,
              retry_after_ms: error.retryAfterMs,
              retry_same_cursor: error.retrySameCursor,
            }),
          ) as AdJson;
        }
        throw failure;
      }
    },
  };
}

export function melonAdPage(response: AdLibraryResult): AdPage {
  const reasons = [...response.truncation] as string[];
  if (response.ads.some((ad) => ad.creative_truncated === true))
    reasons.push("creative_truncated");
  return {
    receiptId: response.id,
    complete: response.complete ?? null,
    partial: response.partial,
    truncated: response.truncated || reasons.includes("creative_truncated"),
    reasons,
    ads: response.ads.map((ad) => ({
      id: ad.archive_id,
      advertiser: ad.page_name,
      active: ad.active,
      ad: creative(ad),
      cards: (ad.cards ?? []).map(creative),
      templateFields: ad.template_fields,
      representativeCardIndex: ad.representative_card_index ?? undefined,
    })),
  };
}
