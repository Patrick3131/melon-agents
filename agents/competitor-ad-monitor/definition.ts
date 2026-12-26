import { behaviors } from "./system";
import { analysisBundle } from "./agent/lib/analysis";
import { defineAgent } from "@melon/agent-contract";
import { selectedModelId } from "@melon/agent-runtime";
import { webCapabilities, webRole } from "@melon/web-researcher/subagent";
import workflow from "@melon/agent-runtime/workflow";
import { sandboxTools } from "@melon/agent-runtime/sandbox-tools";
import { z } from "zod";
import { models } from "./config";
import { instructions, evidence, analystRole, digest } from "./agent/lib/prompt";
import { capabilities, analystFocus } from "./agent/lib/capabilities";
import example from "./examples/input.json" with { type: "json" };
const message = z.object({ message: z.string().min(1) });
export default defineAgent({
  meta: {
    behaviors,
    skillBundles: [analysisBundle],
    id: "competitor-ad-monitor",
    name: "Competitor Ad Monitor",
    version: "0.1.0",

    access: [
      ...["coordinator", "ad_analyst"].map(actor => ({
        actor, resource: "Documents", actions: "Read and write", scope: "Shared workspace", status: "Outside scheduled digests",
      })),
      { actor: "web_researcher", resource: "Documents", actions: "No access", scope: "Private scratch files only", status: "" },
    ],
    capabilities: webCapabilities(),
    description: "Follow changes to competitor ads and discover advertisers on Meta and LinkedIn.",
    instructions:
      "Share a website and a question, or describe your buyers and market. Review the proposed watchlist, check it once or schedule a daily Slack digest. All authorized conversations share the focus, watches and evidence.",
    channelOnly: {
      channel: "Slack",
      examples: [
        example.message,
        "Check the watchlist now.",
        "What changed this week?",
        "Check daily at 9 am Berlin time.",
      ],
    },
  },
  eve: {
    mount: "adwatch",
    models,
    workspaceRoles: ["coordinator", "ad_analyst"],
    lead: {
      name: "Ad monitor coordinator",
      runtimeContext:
        "Scheduled digests replace the interactive brief with this instruction and the same evidence guidance. " +
        digest,
      systemInstructions: instructions + "\n\n" + evidence,
    },
    dynamicTools: {
      ad_library: { ad_library: capabilities.ad_library },
      focus: { focus: capabilities.focus },
      manage: { manage: capabilities.manage },
      results: { results: capabilities.results },
      schedule: { schedule: capabilities.schedule },
    },
    subagents: { web_researcher: webRole, ad_analyst: analystRole },
    specialistTools: {
      ...Object.fromEntries(
        Object.entries({ ...sandboxTools, workflow }).map(([name, tool]) => [
          name,
          { ...tool, roleIds: ["web_researcher"] },
        ]),
      ),
      adwatch__focus: { ...analystFocus, roleIds: ["ad_analyst"] },
      adwatch__results: { ...capabilities.results, roleIds: ["ad_analyst"] },
      adwatch__ad_library: { ...capabilities.ad_library, roleIds: ["ad_analyst"] },
    },
  },
  selectedModel: selectedModelId,
  input: message,
  output: message,
  example,
});
