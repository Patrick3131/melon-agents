import type { MCPClient } from "@ai-sdk/mcp";
import {
  defineMcpClientConnection,
  type McpClientConnectionDefinition,
} from "eve/connections";
import type { ModelAdTool } from "../../ad-library/types";
import { readMcpResult, withMcpClient } from "../../mcp";
import { AdDiscoveryError } from "../../ad-library/types";
import type { ProviderConfig } from "../../config";

export const adyntelMcpUrl = "https://mcp.adyntel.com/sse";
export const metaToolName = "search_facebook_ads";
// This family covers the published advertiser searches, keyword searches, and
// ad details. Adyntel's account and domains-export products are separate.
const adToolNames = [
  metaToolName,
  "search_google_ads",
  "search_tiktok_ads",
  "search_linkedin_ads",
  "search_facebook_ads_by_keyword",
  "search_linkedin_ads_by_keyword",
  "search_tiktok_ads_by_keyword",
  "get_tiktok_ad_details",
];
export function adyntelHeaders(config: ProviderConfig) {
  if (!config.adyntelEmail || !config.adyntelKey)
    throw new AdDiscoveryError(
      "not_configured",
      "Set ADYNTEL_EMAIL and ADYNTEL_API_KEY for ad discovery.",
      "adyntel",
    );
  return {
    "X-Adyntel-Email": config.adyntelEmail,
    "X-Adyntel-Api-Key": config.adyntelKey,
  };
}

export function adyntelConnection(
  config: ProviderConfig,
): McpClientConnectionDefinition | undefined {
  if (!config.adyntelEmail || !config.adyntelKey) return;
  return defineMcpClientConnection({
    url: adyntelMcpUrl,
    description: "Adyntel ad libraries for Meta, Google, LinkedIn, and TikTok.",
    tools: { allow: adToolNames },
    headers: () => adyntelHeaders(config),
    protocolVersionDiscovery: false,
    toolCall: {
      providedArguments: {
        email: () => config.adyntelEmail!,
        api_key: () => config.adyntelKey!,
      },
    },
  });
}

function safeInput(input: Record<string, unknown>) {
  const clean = { ...input };
  delete clean.email;
  delete clean.api_key;
  return clean;
}

async function nativeTools(
  client: MCPClient,
  config: ProviderConfig,
  signal?: AbortSignal,
): Promise<ModelAdTool<unknown>[]> {
  const tools: ModelAdTool<unknown>[] = [];
  let cursor: string | undefined;
  do {
    const list = await client.listTools({
      params: { cursor },
      options: { signal },
    });
    for (const tool of list.tools) {
      if (!adToolNames.includes(tool.name)) continue;
      const required = Array.isArray(tool.inputSchema.required)
        ? tool.inputSchema.required
        : [];
      const credentials = {
        ...(required.includes("email") && { email: config.adyntelEmail }),
        ...(required.includes("api_key") && { api_key: config.adyntelKey }),
      };
      tools.push({
        name: tool.name,
        description: tool.description ?? "",
        inputSchema: {
          ...tool.inputSchema,
          properties: safeInput(tool.inputSchema.properties ?? {}),
          ...(Array.isArray(tool.inputSchema.required) && {
            required: tool.inputSchema.required.filter(
              (k) => k !== "email" && k !== "api_key",
            ),
          }),
        },
        execute: async (input) => {
          try {
            const result = await client.callTool({
              name: tool.name,
              arguments: { ...safeInput(input), ...credentials },
              options: { signal, timeout: 130_000 },
            });
            if (result.isError)
              throw toolError(result.structuredContent ?? result.content);
            const value = readMcpResult(result);
            if (
              value &&
              typeof value === "object" &&
              "error" in value &&
              value.error
            )
              throw toolError(value.error);
            return value;
          } catch (error) {
            signal?.throwIfAborted();
            if (error instanceof AdDiscoveryError) throw error;
            throw toolError(error instanceof Error ? error.message : null);
          }
        },
      });
    }
    cursor = list.nextCursor;
  } while (cursor);
  return tools;
}

export async function withAdyntelTools<T>(
  config: ProviderConfig,
  run: (tools: ModelAdTool<unknown>[]) => Promise<T>,
  request: typeof fetch,
  signal?: AbortSignal,
): Promise<T> {
  const headers = adyntelHeaders(config);
  let opened = false;
  try {
    return await withMcpClient(
      { type: "sse", url: adyntelMcpUrl, headers, fetch: request },
      async (client) => {
        const tools = await nativeTools(client, config, signal);
        opened = true;
        return run(tools);
      },
      signal,
    );
  } catch (error) {
    signal?.throwIfAborted();
    if (opened || error instanceof AdDiscoveryError) throw error;
    throw toolError(error instanceof Error ? error.message : null);
  }
}
function toolError(value: unknown) {
  // Error text can include request details. Map only known conditions and keep
  // the upstream body out of activity events and model-visible error messages.
  const message =
    typeof value === "string" ? value : JSON.stringify(value ?? "");
  if (
    /insufficient credits|payment required|rate limit|quota exceeded|\b(402|429)\b/i.test(
      message,
    )
  )
    return new AdDiscoveryError(
      "rate_limited",
      "Check Adyntel credit balance and capacity before retrying.",
      "adyntel",
    );
  if (
    /invalid api.key|authentication|unauthorized|forbidden|credentials|\b(401|403)\b/i.test(
      message,
    )
  )
    return new AdDiscoveryError(
      "authentication",
      "Check ADYNTEL_EMAIL, ADYNTEL_API_KEY and account access.",
      "adyntel",
    );
  if (
    /advertiser not found|page not found|no facebook (page|url)|could not resolve|\b204\b/i.test(
      message,
    )
  )
    return new AdDiscoveryError(
      "not_found",
      "Adyntel could not resolve the advertiser. Check the advertiser domain.",
      "adyntel",
    );
  if (/invalid (parameters|domain)|validation error|\b422\b/i.test(message))
    return new AdDiscoveryError(
      "invalid_input",
      "Adyntel rejected the advertiser selector. Check the advertiser domain.",
      "adyntel",
    );
  return new AdDiscoveryError(
    "provider_unavailable",
    "Adyntel's advertiser lookup failed. Check service connectivity and retry.",
    "adyntel",
  );
}
