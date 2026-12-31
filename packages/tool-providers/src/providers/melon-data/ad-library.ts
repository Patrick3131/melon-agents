import { dataToolMetadata } from "./metadata";
import { defineTool, offloadContent, type DynamicToolSet } from "eve/tools";
import {
  adLibrarySearchDefinition,
  AdLibraryClientError,
  adSearchFailure,
  searchAds,
  formatAdSearch,
  type AdSearchResult,
  type AdLibrarySearchParams,
} from "@melonlabs/melon-data";
import { nativeSchema } from "../../schema";
import { providerConfig, serviceOrigin, type ProviderConfig } from "../../config";

export const melonAdDefinition = dataToolMetadata(adLibrarySearchDefinition);

export { searchAds as callMelonAdLibrary };

export function melonAdLibraryTool(config: ProviderConfig): DynamicToolSet {
  if (!config.discoveryUrl) return {};
  const origin = serviceOrigin(config.discoveryUrl, "DISCOVERY_BASE_URL");
  return {
    [melonAdDefinition.name]: defineTool({
      description: melonAdDefinition.description,
      inputSchema: melonAdDefinition.inputSchema,
      outputSchema: nativeSchema(adLibrarySearchDefinition.outputSchema),
      // Eve workflow programs and collectors still receive the complete result.
      toModelOutput: offloadContent({
        fallback: "summary",
        toModelOutput: output => ({ type: "text", value: formatAdSearch(output as AdSearchResult) }),
      }),
      async execute(input, ctx) {
        const params = input as AdLibrarySearchParams;
        try {
          return await searchAds(params, {
            env: { DISCOVERY_BASE_URL: origin },
            signal: ctx.abortSignal,
          });
        } catch (error) {
          if (!(error instanceof AdLibraryClientError)) throw error;
          // Preserve the SDK error type and validation metadata for Studio inspection.
          error.message = adSearchFailure(params, error).text;
          throw error;
        }
      },
    }),
  };
}

// Keep structured pages intact for deterministic collectors, including partial responses.
export async function searchAdPage(
  input: AdLibrarySearchParams & { platform: "meta" | "linkedin" },
  signal: AbortSignal,
  config = providerConfig(),
) {
  const { response } = await searchAds(input, {
    env: { DISCOVERY_BASE_URL: serviceOrigin(config.discoveryUrl ?? "", "DISCOVERY_BASE_URL") },
    signal,
  });
  if (!("ads" in response) || response.provider === "google_ads_transparency")
    throw Error("Unexpected advertising provider");
  return response;
}
