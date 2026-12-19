import { defineDynamic } from "eve/tools";
import { researchTools } from "@melon/tool-providers/research";
import { providerConfig } from "@melon/tool-providers/research-web";
import { bindWebTool, type ResearchAccess } from "./bind";
import crawl from "./crawl";
import crawl_read from "./crawl_read";
import crawl_interact from "./crawl_interact";
import web_answer from "./web_answer";

type Binding = {
  name: string;
  enabled?: (config: ReturnType<typeof providerConfig>) => boolean;
  failureNote?: string;
};
const bindings: Binding[] = [crawl, crawl_read, crawl_interact, web_answer];

// Keep the catalog and Eve's live tools on the same provider selection.
function sources() {
  const config = providerConfig();
  return researchTools(config).flatMap((tool) => {
    const binding = bindings.find(({ name }) => name === tool.name);
    if (tool.group !== "web" || !binding || binding.enabled?.(config) === false) return [];
    return [{ tool, failureNote: binding.failureNote }];
  });
}

export function webCapabilities(role = "web_researcher") {
  return sources().map(({ tool: { name, description, inputSchema } }) => ({
    name,
    description,
    schema: inputSchema,
    roleIds: [role],
    conditional: true,
  }));
}

export type { ResearchAccess } from "./bind";

export function researchToolsFor(allowed: ResearchAccess) {
  return Object.fromEntries(
    sources().map(({ tool, failureNote }) => [tool.name, bindWebTool(tool, allowed, failureNote)]),
  );
}

export function webTools(allowed: ResearchAccess) {
  const child: ResearchAccess = session => !!session.parent && allowed(session);
  return defineDynamic(({ session }) => child(session) ? researchToolsFor(child) : null);
}
