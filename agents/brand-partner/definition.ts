import example from "./examples/input.json" with { type: "json" };
import { partnerInstructions, specialistPrompt } from "./agent/lib/prompt";
import { capabilities } from "./agent/lib/research";
import { defineAgent, type RunContext } from "@melon/agent-contract";
import { readerTools, editorTools } from "./agent/lib/roster";
import {
  role,
  specialistName,
  discover_identity,
  research_partnership,
  launch,
  memo,
  type Launch,
  type Result,
} from "./contracts";
import { selectedModelId } from "@melon/agent-runtime";

export function brandPartner(execute: (request: Launch, context: RunContext) => Promise<Result>) {
  return defineAgent({
    meta: {
      id: "brand-partner",
      capabilities,
      conversation: { field: "question", placeholder: "Share a creator link, brand name or redacted brief. What would you like to decide?" },
      name: "Brand Partnerships",
      version: "0.1.0",
      description:
        "Evaluate a brief, compare creators or prepare a pitch with linked evidence. Use public or redacted information in the shared workbench.",
      instructions:
        "Mention the assistant in Slack or send a DM. Start with a name, a profile link or an inbound message. The assistant finds the public sources. Review any draft before sending.",
      entryPoints: [
        {
          channel: "Slack",
          description: "Mention the assistant in a configured channel or DM.",
        },
        { channel: "Dashboard", description: "Start a chat in Conversations with public or redacted details." },
      ],
    },
    eve: {
      mount: "partner",
      dynamicTools: {
        discover_identity: { discover_identity: discover_identity },
        research_partnership: { research_partnership: research_partnership },
        roster: { roster: readerTools.roster },
        save_creator: {
          save_creator: editorTools.save_creator,
          private_context: editorTools.private_context,
        },
      },
      lead: {
        systemInstructions: partnerInstructions,
        name: "Partnership coordinator",
        runtimeContext:
          "Each turn also includes the current request and available conversation context. Slack permissions determine which private tools are available.",
        scope:
          "Chooses the research sources and specialists. Roster access depends on Slack permissions. Only editors in a direct message can review private records or approve changes.",
      },
      subagents: Object.fromEntries(
        role.options.map((id) => [
          specialistName(id),
          {
            id,
            name: id[0].toUpperCase() + id.slice(1) + " researcher",
            systemInstructions: specialistPrompt(id),
            runtimeContext:
              "The coordinator supplies public identifiers, focus, optional source selection and any previously collected evidence.",
            scope:
              "This specialist directly researches " +
              {
                brand:
                  "web and Reddit discussions, YouTube, social posts, advertising campaigns in configured libraries",
                creator:
                  "portfolio links, social posts, YouTube, transcripts, web, Reddit and advertiser campaigns",
                contact: "Public pages, business contacts, optional Hunter enrichment and Cheap Verifier email checks, LinkedIn profiles and official programs.",
              }[id] +
              ". Source selection can narrow the available tools for a request.",
          },
        ]),
      ),
    },
    selectedModel: selectedModelId,
    input: launch,
    output: memo,
    example,
    async run(value, context) {
      if (!context) throw new Error("Run in the Eve backend.");
      return execute(launch.parse(value), context);
    },
  });
}
