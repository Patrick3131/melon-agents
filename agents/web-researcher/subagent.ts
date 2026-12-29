import { delegatedSelection, webCompaction } from "@melon/agent-runtime";
import { defineAgent, defineDynamic, type DefinedAgent } from "eve";
import { defineInstructions } from "eve/instructions";
import { workflowGuide } from "@melon/agent-runtime/workflow";
import { webTools, type ResearchAccess } from "@melon/agent-runtime/web-tools";
import role from "./agent.generated.json";
import { researchPrompt } from "./agent/lib/prompt";

export { webCapabilities } from "@melon/agent-runtime/web-tools";

const instructions = researchPrompt(workflowGuide);

export const webRole = {
  name: role.name,
  description: role.description,
  systemInstructions: instructions,
};
export const webInstructions = defineInstructions({ content: instructions });

// Each extension supplies its own authorization. Eve owns the task, tool namespace
// and sandbox. The same task session also owns the crawler's saved pages.
export function webResearcher(allowed: ResearchAccess, model?: string) {
  const agent = defineDynamic<DefinedAgent | null>((ctx) => {
    if (!allowed(ctx.session)) return null;
    const selection = delegatedSelection(ctx.model.id, model);
    return defineAgent({
      description: webRole.description,
      ...selection,
      ...webCompaction(selection.model),
    });
  });
  return { agent, tools: webTools(allowed) };
}
