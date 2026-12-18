import { piToolMetadata } from "./metadata";
import { defineTool, type DynamicToolSet } from "eve/tools";
import {
  adLibrarySearchDefinition,
  AdLibraryClientError,
  getLinkedInAdDetail,
  searchAdLibrary,
  searchGoogleAds,
  searchLinkedInAds,
  type AdLibraryOptions,
  type AdLibrarySearchParams,
} from "@melonlabs/melon-data";
import { nativeSchema } from "../../schema";
import { providerConfig, serviceOrigin, type ProviderConfig } from "../../config";

export const melonAdDefinition = piToolMetadata(adLibrarySearchDefinition);

// The standalone SDK publishes the native tool metadata and platform clients.
// This is the single harness binding shared by Eve and the destination workflow.
export async function callMelonAdLibrary(
  input: AdLibrarySearchParams,
  options: AdLibraryOptions,
) {
  const { platform, ad_id, ...args } = input;
  if (!["meta", "google", "linkedin"].includes(platform))
    throw new AdLibraryClientError("invalid_request");
  if (ad_id !== undefined) {
    if (
      platform !== "linkedin" ||
      Object.keys(args).some((key) => key !== "timeout_ms")
    )
      throw new AdLibraryClientError("invalid_request");
    return {
      platform,
      status: "ok",
      response: await getLinkedInAdDetail(
        { ad_id, timeout_ms: args.timeout_ms },
        options,
      ),
    };
  }
  const response =
    platform === "meta"
      ? await searchAdLibrary(args, options)
      : platform === "linkedin"
        ? await searchLinkedInAds(args, options)
        : await searchGoogleAds(args, options);
  let next: AdLibrarySearchParams | undefined;
  let restart: AdLibrarySearchParams | undefined;
  if (response.complete !== true) {
    if (
      response.provider === "meta_ad_library" &&
      args.domain &&
      response.resolved_page?.page_id
    ) {
      // The service only accepts a cursor on keyword/page_id lookups.
      restart = { ...input, page_id: response.resolved_page.page_id };
      delete restart.domain;
      delete restart.cursor;
    } else if (response.next_cursor) {
      next = { ...input, cursor: response.next_cursor };
    }
  }
  return {
    platform,
    status: response.partial ? "partial" : "ok",
    response,
    ...(next && { next_request: next }),
    ...(restart && { resolved_page_request: restart }),
  };
}

export function melonAdLibraryTool(config: ProviderConfig): DynamicToolSet {
  if (!config.discoveryUrl) return {};
  const origin = serviceOrigin(config.discoveryUrl, "DISCOVERY_BASE_URL");
  return {
    [melonAdDefinition.name]: defineTool({
      description: melonAdDefinition.description,
      inputSchema: melonAdDefinition.inputSchema,
      outputSchema: nativeSchema(adLibrarySearchDefinition.outputSchema),
      execute: (input, ctx) =>
        callMelonAdLibrary(input as AdLibrarySearchParams, {
          env: { DISCOVERY_BASE_URL: origin },
          signal: ctx.abortSignal,
        }),
    }),
  };
}

// Keep structured pages intact for deterministic collectors, including partial responses.
export async function searchAdPage(
  input: AdLibrarySearchParams & { platform: "meta" | "linkedin" },
  signal: AbortSignal,
  config = providerConfig(),
) {
  const { response } = await callMelonAdLibrary(input, {
    env: { DISCOVERY_BASE_URL: serviceOrigin(config.discoveryUrl ?? "", "DISCOVERY_BASE_URL") },
    signal,
  });
  if (!("ads" in response) || response.provider === "google_ads_transparency")
    throw Error("Unexpected advertising provider");
  return response;
}
