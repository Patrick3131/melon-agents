import type { AgentModels } from "@melon/agent-contract";

// Leave undefined to inherit the deployment default or the lead's model.
export const models: AgentModels<"web_researcher" | "ad_analyst"> = {
  lead: undefined,
  subagents: {
    ad_analyst: undefined,
    web_researcher: undefined,
  },
};

export function adwatchConfig() {
  const botToken = process.env.ADWATCH_SLACK_BOT_TOKEN;
  const signingSecret = process.env.ADWATCH_SLACK_SIGNING_SECRET;
  const port = process.env.ADWATCH_SIMULATOR_PORT;
  const channels = (process.env.ADWATCH_SLACK_CHANNELS ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter((value) => /^[CG][A-Z0-9]+$/.test(value));
  const destination =
    process.env.ADWATCH_SLACK_NOTIFY_CHANNEL?.trim() || (channels.length === 1 ? channels[0] : undefined);
  const team = process.env.ADWATCH_SLACK_TEAM;
  return {
    channels,
    notify:
      team && botToken && signingSecret && destination && channels.includes(destination)
        ? destination
        : undefined,
    route: "/eve/v1/slack/adwatch",
    team,
    appToken: process.env.ADWATCH_SLACK_APP_TOKEN,
    botToken,
    signingSecret,
    simulator:
      botToken === "xoxb-adwatch-fixture" &&
      signingSecret === "adwatch-fixture-only" &&
      port &&
      /^\d{4,5}$/.test(port)
        ? "http://127.0.0.1:" + port + "/api/"
        : undefined,
    users: "channel" as const,
    digest: true,
    dms: false,
    enabled: !!process.env.DISCOVERY_BASE_URL,
  };
}

export const toolLabels = {
  ad_library: "Exploring ads",
  manage: "Ad watchlist and checks",
  ad_analyst: "Ad intelligence analysis",
  web_researcher: "Website research",
};
