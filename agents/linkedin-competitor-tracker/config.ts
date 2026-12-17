import type { AgentModels } from "@melon/agent-contract";

// Leave undefined to inherit the deployment default or the lead's model.
export const models: AgentModels<"post_analyst" | "web_researcher"> = {
  lead: undefined,
  subagents: {
    post_analyst: undefined,
    web_researcher: undefined,
  },
};

export function trackerConfig() {
  const botToken = process.env.TRACKER_SLACK_BOT_TOKEN;
  const signingSecret = process.env.TRACKER_SLACK_SIGNING_SECRET;
  const port = process.env.TRACKER_SIMULATOR_PORT;
  const channels = (process.env.TRACKER_SLACK_CHANNELS ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter((value) => /^[CG][A-Z0-9]+$/.test(value));
  const destination =
    process.env.TRACKER_SLACK_NOTIFY_CHANNEL?.trim() ||
    (channels.length === 1 ? channels[0] : undefined);
  const team = process.env.TRACKER_SLACK_TEAM;
  return {
    channels,
    notify: team && botToken && signingSecret && destination && channels.includes(destination) ? destination : undefined,
    route: "/eve/v1/slack/tracker",
    team,
    appToken: process.env.TRACKER_SLACK_APP_TOKEN,
    botToken,
    signingSecret,
    simulator:
      botToken === "xoxb-tracker-fixture" &&
      signingSecret === "tracker-fixture-only" &&
      port &&
      /^\d{4,5}$/.test(port)
        ? "http://127.0.0.1:" + port + "/api/"
        : undefined,
    users: "channel" as const,
    digest: true,
    dms: false,
    enabled: !!process.env.MONID_API_KEY,
  };
}

export const toolLabels = {
  web_researcher: "Website research",
  post_analyst: "LinkedIn post analysis",
};
