import { scheduledAddress } from "@melon/agent-runtime/slack";
import { registerScheduledChat, scheduleClock } from "@melon/backend/scheduled-tools";
import report, { reports } from "./reports";
import { trackerConfig } from "@melon/linkedin-competitor-tracker/config";
import { schedules } from "eve/schedules";
import slack from "../channels/tracker-slack";
import { sql } from "@melon/backend/store";
import { checkDue } from "@melon/linkedin-competitor-tracker/host/checks";

export default scheduleClock({
  agentId: "linkedin-competitor-tracker",
  provider: reports,
  connect: () => schedules(report),
  enabled: () => !!trackerConfig().notify,
  run: ({ to, appAuth }) =>
    checkDue(sql, async (team, channelId, run, threadTs) => {
      const receipt = await to(slack, { channelId, threadTs }).send("Summarize saved tracker run " + run + " using the people tool.", {
        auth: {
          ...appAuth,
          authenticator: "tracker-digest",
          attributes: { melonMount: "tracker", team_id: team, channel_id: channelId, run },
        },
        idempotencyKey: ["tracker", team, channelId, run].join(":"),
      });
      await registerScheduledChat("linkedin-competitor-tracker", run, "Check watchlist",
        scheduledAddress(team, channelId), receipt);
    }),
});
