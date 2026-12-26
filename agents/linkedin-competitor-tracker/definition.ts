import { behaviors } from "./system";
import workflow from "@melon/agent-runtime/workflow";
import { sandboxTools } from "@melon/agent-runtime/sandbox-tools";
import { analystDescription, audience, readPost, remember } from "./agent/lib/capabilities";
import { defineAgent } from "@melon/agent-contract";
import { webCapabilities, webRole } from "@melon/web-researcher/subagent";
import { models } from "./config";
import { selectedModelId } from "@melon/agent-runtime";
import { z } from "zod";
import example from "./examples/input.json" with { type: "json" };
import { instructions, analyst } from "./agent/lib/prompt";

export default defineAgent({
  meta: {
    behaviors,
    id: "linkedin-competitor-tracker",
    capabilities: webCapabilities(),
    version: "0.1.0",
    name: "LinkedIn Competitor Tracker",
    description:
      "Track up to 10 LinkedIn profiles or company pages. Check now, once at a future time or on a recurring schedule to see who commented or reacted to new posts and those from the past three days.",
    instructions:
      "Send a profile or company link here or mention the bot in Slack. Before adding an account, I check the latest post date and typical reactions across up to five posts in 90 days. I flag quiet accounts and collect participants for accepted profiles immediately. All authorized connections share one focus, watchlist, schedule and engagement history. Each thread has its own conversation. Tell me who matters, share your company website for a suggested customer profile, or edit monitoring-focus.md in Workspace. I’ll ask before saving a website-based suggestion. This guides highlights and keeps all participants available. Ask for a single check later or set a recurring schedule. One-time checks leave recurring timing unchanged. Pause, resume or change it by mentioning the bot.\n\nSend a single post link for a one-time preview. It won’t change the watchlist or count toward repeat activity. Follow up in the same thread without another mention.",
    workspace: false,
    channelOnly: {
      channel: "Slack",
      examples: [
        "Who are we monitoring, and when was the last check?",
        "Use our website to suggest who to prioritize. Show me the focus before saving.",
        "Add [LinkedIn profile URL] for posts about clinical evaluation.",
        "Focus on regulatory affairs specialists at European medical device manufacturers.",
        "Check every weekday at 9 am Berlin time.",
        "Pause monitoring.",
        "Who engaged with two or more watched profiles in the last 30 days?",
        "Show me people with regulatory affairs in their headline.",
      ],
    },
  },
  eve: {
    models,
    mount: "tracker",
    lead: { name: "Tracker coordinator", systemInstructions: instructions },
    dynamicTools: {
      focus: { focus: audience.focus },
      manage: { manage: audience.manage },
      people: { people: audience.people },
      schedule: { schedule: audience.schedule },
      sandbox: sandboxTools,
    },
    specialistTools: {
      ...sandboxTools,
      workflow,
      read_post: { ...readPost, roleIds: ["post_analyst"] },
      remember: { ...remember, roleIds: ["post_analyst"] },
    },
    subagents: {
      web_researcher: webRole,
      post_analyst: {
        name: "Post analyst",
        description: analystDescription,
        systemInstructions: analyst,
      },
    },
  },
  selectedModel: selectedModelId,
  input: z.object({ url: z.url() }),
  example,
  output: z.object({ message: z.string() }),
});
