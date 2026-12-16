import { analystDescription, audience, remember } from "./agent/lib/capabilities";
import { defineAgent } from "@melon/agent-contract";
import { selectedModelId } from "@melon/agent-runtime";
import { z } from "zod";
import example from "./examples/input.json" with { type: "json" };
import { instructions, analyst } from "./agent/lib/prompt";

export default defineAgent({
  meta: {
    id: "linkedin-competitor-tracker",
    version: "0.1.0",
    name: "LinkedIn Competitor Tracker",
    description:
      "Watch up to 10 LinkedIn profiles or company pages. Check on demand or set a schedule in Slack. Each check finds new posts and revisits posts from the last three days for new comments and reactions. Slack highlights first-time and returning participants.",
    instructions:
      "Mention the bot with a profile or company link. Before adding an account, I check the latest post date and typical reactions across up to five posts in 90 days. I flag quiet accounts and collect participants for accepted profiles immediately. All authorized connections share one focus, watchlist, schedule and engagement history. Each thread has its own conversation. Describe who matters to you in Slack or edit monitoring-focus.md in Workspace. This guides highlights and keeps all participants available. Recurring checks are off until you ask for a schedule. Pause, resume or change it by mentioning the bot.\n\nSend a single post link for a one-time preview. It won’t change the watchlist or count toward repeat activity. Follow up in the same thread without another mention.",
    workspace: false,
    channelOnly: {
      channel: "Slack",
      examples: [
        "Who are we monitoring, and when was the last check?",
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
    mount: "tracker",
    lead: { name: "Tracker coordinator", systemInstructions: instructions },
    dynamicTools: { audience },
    specialistTools: { remember },
    subagents: {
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
