import { behaviors } from "./system";
import workflow from "@melon/agent-runtime/workflow";
import example from "./examples/input.json" with { type: "json" };
import { partnerInstructions, specialistPrompt } from "./agent/lib/prompt";
import { capabilities, descriptions } from "./agent/lib/research";
import { defineAgent, type RunContext } from "@melon/agent-contract";
import { readerTools } from "./agent/lib/roster";
import {
  role,
  specialistName,
  launch,
  memo,
  type Launch,
  type Result,
} from "./contracts";
import { models } from "./config";
import { selectedModelId } from "@melon/agent-runtime";

export function brandPartner(execute: (request: Launch, context: RunContext) => Promise<Result>) {
  return defineAgent({
    meta: {
      behaviors,
      id: "brand-partner",
      capabilities,
      conversation: { field: "question", placeholder: "Paste a creator’s profile link or describe an offer to review…" },
      name: "Brand Partnerships",
      version: "0.1.0",
      description:
        "Find relevant advertisers for a creator, assess an offer or prepare for a meeting. Use public or redacted information in the shared workbench.",
      instructions:
        "Mention the assistant in Slack or send a DM. Start with a name, a profile link or an inbound message. The assistant finds the public sources. Review any draft before sending.",
      entryPoints: [
        {
          channel: "Slack",
          description: "Mention the assistant in a configured channel or DM.",
        },
        { channel: "Dashboard", description: "Start a chat in Chats with public or redacted details." },
      ],
    },
    eve: {
      models,
      mount: "partner",
      specialistTools: { workflow },
      dynamicTools: {
        roster: { roster: readerTools.roster },
      },
      lead: {
        systemInstructions: partnerInstructions,
        name: "Partnership coordinator",
        runtimeContext:
          "Each turn also includes the current request and available conversation context. DMs and approved channels use the same team files.",
        scope:
          "Connects creator and brand evidence to a pitch, meeting or offer. Slack threads share the Markdown roster, research and outreach notes. Optional roster imports are read-only.",
      },
      subagents: Object.fromEntries(
        role.options.map((id) => [
          specialistName(id),
          {
            id,
            name: id[0].toUpperCase() + id.slice(1) + " researcher",
            description: descriptions[id],
            systemInstructions: specialistPrompt(id),
            runtimeContext:
              "The coordinator supplies public identifiers, focus, optional source selection and any previously collected evidence.",
            scope: {
              brand:
                "Discovers advertisers by topic and market. Checks current products and messages against campaign pages, social posts and ad samples. Looks for evidence of past creator partnerships.",
              creator:
                "Uses examples from the creator’s own channels to understand their voice, recurring themes and how a product could fit.",
              contact:
                "Checks public professional profiles and official programs, with optional Hunter enrichment and Cheap Verifier email checks.",
            }[id],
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
