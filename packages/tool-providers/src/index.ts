import type { DynamicConnectionSet } from "eve/connections";
import type { DynamicToolSet } from "eve/tools";
import { providerConfig } from "./config";
import { adyntelConnection } from "./providers/adyntel/connection";
import { firecrawlConnection } from "./providers/firecrawl/web";
import { melonAdLibraryTool } from "./providers/melon-data/ad-library";
import { melonWebTools } from "./providers/melon-data/web";

export function providerTools(config = providerConfig()): DynamicToolSet | null {
  const tools = {
    ...(config.adProvider === "melon-data" && melonAdLibraryTool(config)),
    ...(config.webProvider === "melon-data" && melonWebTools(config)),
  };
  return Object.keys(tools).length ? tools : null;
}

export function providerConnections(config = providerConfig()): DynamicConnectionSet | null {
  const adyntel = config.adProvider === "adyntel" && adyntelConnection(config);
  const firecrawl = config.webProvider === "firecrawl" && firecrawlConnection(config);
  if (!adyntel && !firecrawl) return null;
  return { ...(adyntel && { adyntel }), ...(firecrawl && { firecrawl }) };
}
