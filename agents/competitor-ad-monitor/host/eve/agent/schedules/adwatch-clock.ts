import { defineSchedule } from "eve/schedules";
import { sql } from "@melon/backend/store";
import { registerScheduledChat } from "@melon/backend/scheduled-tools";
import { scheduledAddress } from "@melon/agent-runtime/slack";
import { tick } from "@melon/competitor-ad-monitor/host/clock";
import slack from "../channels/adwatch-slack";

export default defineSchedule({
  cron: "* * * * *",
  timezone: "UTC",
  run({ to, appAuth, waitUntil }) {
    waitUntil(
      tick(sql, async (team, channelId, run) => {
        const receipt = await to(slack, { channelId }).send(
          "Summarize saved ad check " + run + " using results.",
          {
            auth: {
              ...appAuth,
              authenticator: "adwatch-digest",
              attributes: { melonMount: "adwatch", team_id: team, channel_id: channelId, run },
            },
            idempotencyKey: ["adwatch", team, channelId, run].join(":"),
          },
        );
        await registerScheduledChat(
          "competitor-ad-monitor",
          run,
          "Daily ad check",
          scheduledAddress(team, channelId),
          receipt,
        );
      }),
    );
  },
});
