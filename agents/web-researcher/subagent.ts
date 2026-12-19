import { delegatedSelection, webCompaction } from "@melon/agent-runtime";
import { defineAgent, defineDynamic, type DefinedAgent } from "eve";
import { defineInstructions } from "eve/instructions";
import { workflowGuide } from "@melon/agent-runtime/workflow";
import { webTools, type ResearchAccess } from "@melon/agent-runtime/web-tools";
import { researchPrompt } from "./agent/lib/prompt";

export { webCapabilities } from "@melon/agent-runtime/web-tools";

const instructions = researchPrompt("coordinator", workflowGuide);

export const webRole = {
  name: "Web researcher",
  description:
    "Discover and verify public websites, documents and company claims. Use for independent corroboration and original listings. Prefer a connected platform specialist for native posts, comments or transcripts when available.",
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
