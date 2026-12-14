import { resolve } from "node:path";

export type AdProvider = "melon-data" | "monid";
export type WebProvider = "melon-data" | "monid";

// Read on use so configuring a research provider is optional for other agents.
export function providerConfig(env = process.env) {
  const provider = env.TOOL_PROVIDER?.trim();
  return {
    socialProvider: provider || "melon-data",
    contactProvider: env.HUNTER_API_KEY?.trim() ? "hunter" : undefined,
    cheapVerifierKey: env.CHEAP_VERIFIER_API_KEY?.trim(),
    hunterKey: env.HUNTER_API_KEY?.trim(),
    monidKey: env.MONID_API_KEY?.trim(),
    adProvider: provider || env.AD_LIBRARY_PROVIDER?.trim() || "melon-data",
    webProvider: provider || env.WEB_TOOLS_PROVIDER?.trim() || "melon-data",
    discoveryUrl: env.DISCOVERY_BASE_URL?.trim(),
    searxngUrl: env.SEARXNG_URL?.trim(),
    crawlUrl: env.MELON_CRAWL_URL?.trim(),
    crawlToken: env.CRAWL4AI_API_TOKEN?.trim(),
    deepseekKey: env.DEEPSEEK_API_KEY?.trim(),
    crawlRoot: resolve(
      env.WORKFLOW_LOCAL_DATA_DIR || ".eve/.workflow-data",
      "crawl-evidence",
    ),
  };
}

export type ProviderConfig = ReturnType<typeof providerConfig>;

export function serviceOrigin(value: string, setting: string) {
  const url = URL.parse(value);
  if (
    !url ||
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  ) {
    throw new Error(`Set ${setting} to the service's complete HTTP(S) origin.`);
  }
  return url.origin;
}
