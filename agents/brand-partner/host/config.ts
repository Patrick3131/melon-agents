export function partnershipConfig() {
  return {
    simulator:
      process.env.SLACK_BOT_TOKEN === "xoxb-local-simulation" &&
      process.env.SLACK_SIGNING_SECRET === "local-simulation-only" &&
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
    editors: (process.env.PARTNER_SLACK_EDITORS || "")
      .split(",")
      .filter(Boolean),
  };
}

export async function startLocal(port: string) {
  if (process.env.SLACK_APP_TOKEN && process.env.PARTNER_SLACK_TEAM && port === "3211") {
    const bridge = new URL("../scripts/slack.mjs", import.meta.url);
    await import(bridge.href).catch(() => console.warn("Slack is offline. Check local credentials."));
  }
}
