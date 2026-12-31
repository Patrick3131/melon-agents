import { defineTool, offloadContent } from "eve/tools";
import { redditTool } from "./providers/melon-data/reddit";
import { providerConfig, type ProviderConfig } from "./config";
import { melonResearch } from "./providers/melon-data/research";
import { melonWebTools, type ResearchTools } from "./providers/melon-data/web";

export { providerConfig, melonWebTools, type ResearchTools };

// The caller selects public research groups and owns session authorization.
// Keep web evidence scoped to the Eve session through the existing web adapter.
export function melonResearchTools(
  groups: readonly ("web" | "reddit" | "youtube" | "social")[],
  config: ProviderConfig = providerConfig(),
): ResearchTools {
  const web = groups.includes("web") ? melonWebTools(config) : {};
  if (!config.discoveryUrl) return web;
  const { youtube, social } = melonResearch(config);
  const selected = [
    ...(groups.includes("youtube") ? youtube : []),
    ...(groups.includes("social") ? social : []),
  ];
  return {
    ...web,
    ...(groups.includes("reddit") && {
      reddit: redditTool(config.discoveryUrl),
    }),
    ...Object.fromEntries(selected.map(({ name, description, inputSchema, run }) => [
      name,
      defineTool({
        description,
        inputSchema,
        toModelOutput: offloadContent({ fallback: "summary" }),
        execute: (input, ctx) => run(input, ctx.abortSignal),
      }),
    ])),
  };
}
