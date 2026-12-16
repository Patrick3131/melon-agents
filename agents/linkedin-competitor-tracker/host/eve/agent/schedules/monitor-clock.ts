import { defineSchedule } from "eve/schedules";
import slack from "../channels/tracker-slack";
import { sql } from "@melon/backend/store";
import { checkDue } from "@melon/linkedin-competitor-tracker/host/checks";

export default defineSchedule({
  cron: "* * * * *",
  timezone: "UTC",
  async run({ to, waitUntil, appAuth }) {
    waitUntil(
      checkDue(sql, async (team, channelId, run) => {
        const key = ["tracker", team, channelId, run].join(":");
        await to(slack, { channelId }).send(
          "Summarize saved tracker run " + run + " using the people tool.",
          {
            auth: {
              ...appAuth,
              authenticator: "tracker-digest",
              attributes: { team_id: team, channel_id: channelId, run },
            },
            idempotencyKey: key,
          },
        );
      }),
    );
  },
});
