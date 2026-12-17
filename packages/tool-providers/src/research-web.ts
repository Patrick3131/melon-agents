import { defineTool, type DynamicToolSet } from "eve/tools";
import { providerConfig, type ProviderConfig } from "./config";
import { melonResearch } from "./providers/melon-data/research";
import { melonWebTools } from "./providers/melon-data/web";

export { providerConfig, melonWebTools };

// The caller selects public research groups and owns session authorization.
// Keep web evidence scoped to the Eve session through the existing web adapter.
export function melonResearchTools(
  groups: readonly ("web" | "reddit" | "youtube" | "social")[],
  config: ProviderConfig = providerConfig(),
): DynamicToolSet {
  const web = groups.includes("web") ? melonWebTools(config) : {};
  if (!config.discoveryUrl) return web;
  const { reddit, youtube, social } = melonResearch(config);
  const selected = [
    ...(groups.includes("reddit") ? [reddit] : []),
    ...(groups.includes("youtube") ? youtube : []),
    ...(groups.includes("social") ? social : []),
  ];
  return {
    ...web,
    ...Object.fromEntries(selected.map(({ name, description, inputSchema, run }) => [
      name,
      defineTool({
        description,
        inputSchema,
        execute: (input, ctx) => run(input, ctx.abortSignal),
      }),
    ])),
  };
}
