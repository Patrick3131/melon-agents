import { providerConfig, type ProviderConfig } from "../config";
import { cheapVerifier } from "../providers/cheap-verifier/email";
import { hunterContact } from "../providers/hunter/contact";
import { monidResearch } from "../providers/monid/research";
import { crawlResearch } from "../providers/melon-data/crawl";
import { melonResearch } from "../providers/melon-data/research";
import type { ResearchTool } from "./types";
export { hunterContact, hunterContactInput } from "../providers/hunter/contact";
export type {
  ResearchTool,
  ResearchResult,
  ResearchGroup,
  Observation,
} from "./types";

export function researchTools(config = providerConfig()): ResearchTool[] {
  const melon = melonResearch(config);
  return [
    ...[
      ...melon.web,
      ...melon.youtube,
      ...melon.social,
      melon.reddit,
      melon.ads,
    ].filter((t) => selected(config, t) === "melon-data"),
    ...crawlResearch(config),
    ...selectedMonidTools(config),
    ...(config.cheapVerifierKey ? [cheapVerifier(config.cheapVerifierKey)] : []),
    ...(config.contactProvider === "hunter" && config.hunterKey ? [hunterContact(config.hunterKey)] : []),
  ];
}

function selected(config: ProviderConfig, tool: ResearchTool) {
  return tool.group === "web"
    ? config.webProvider
    : tool.group === "ads"
      ? config.adProvider
      : config.socialProvider;
}
export function selectedMonidTools(config: ProviderConfig) {
  return monidResearch(config).filter((t) => selected(config, t) === "monid");
}
