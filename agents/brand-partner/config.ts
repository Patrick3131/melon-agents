import type { AgentModels } from "@melon/agent-contract";

// Leave undefined to inherit the deployment default or the lead's model.
export const models: AgentModels<"brand_research" | "contact_research" | "creator_research"> = {
  lead: undefined,
  subagents: {
    brand_research: undefined,
    contact_research: undefined,
    creator_research: undefined,
  },
};

export function partnershipConfig() {
  const botToken = process.env.PARTNER_SLACK_BOT_TOKEN;
  const signingSecret = process.env.PARTNER_SLACK_SIGNING_SECRET;
  return {
    threadHistory: true,
    route: "/eve/v1/slack",
    appToken: process.env.PARTNER_SLACK_APP_TOKEN,
    botToken,
    signingSecret,
    simulator:
      botToken === "xoxb-local-simulation" &&
      signingSecret === "local-simulation-only" &&
      /^\d{4,5}$/.test(process.env.PARTNER_SIMULATOR_PORT ?? "")
        ? "http://127.0.0.1:" + process.env.PARTNER_SIMULATOR_PORT + "/api/"
        : undefined,
    lists: process.env.PARTNER_ROSTERS || "{}",
    key: process.env.MELON_INTERNAL_KEY,
    origin: "http://127.0.0.1:" + (process.env.PORT || "3211"),
    directory: process.env.WORKFLOW_LOCAL_DATA_DIR || ".eve/.workflow-data",
    team: process.env.PARTNER_SLACK_TEAM,
    users: (process.env.PARTNER_SLACK_USERS || "").split(",").filter(Boolean),
    channels: (process.env.PARTNER_SLACK_CHANNELS || "")
      .split(",")
      .filter(Boolean),
  };
}

export const toolLabels = {
  brand_research: "Brand research",
  creator_research: "Creator research",
  contact_research: "Contact research",
};
