import { scheduledAddress } from "@melon/agent-runtime/slack";
import { registerScheduledChat } from "@melon/backend/scheduled-tools";
import { slackSchedules } from "@melon/agent-runtime/slack-schedules";
import { sqlSchedules } from "@melon/agent-runtime/schedule-provider";
import { sql } from "@melon/backend/store";
import { workbenchMode } from "@melon/backend/config";
import { authorize } from "@melon/linkedin-competitor-tracker/host/access";
import { trackerConfig } from "@melon/linkedin-competitor-tracker/host/config";
import slack from "../channels/tracker-slack";

export const reports = sqlSchedules(sql);
export default slackSchedules({
  id: "tracker-reports",
  description:
    "Send a one-time or recurring Slack report from saved participants. Never collects LinkedIn data.",
  mount: "tracker",
  clock: "monitor-clock",
  adapter: "tracker_reports",
  provider: reports.provider,
  config: trackerConfig,
  local: () => workbenchMode() === "local",
  canManage(session) {
    const grant = authorize(session);
    return !!grant && !("digest" in grant) && !("report" in grant);
  },
  async run({ payload, occurrence, to }) {
    const receipt = await to(slack, { channelId: payload.notify, threadTs: payload.origin?.thread }).send(
      "Read-only report from saved results. Use people. If no checks ran in the requested period, say so.\n" +
        payload.task,
      { idempotencyKey: occurrence.executionId },
    );
    await registerScheduledChat("linkedin-competitor-tracker", occurrence.executionId,
      occurrence.displayName || occurrence.name, scheduledAddress(payload.team, payload.notify), receipt);
  },
});
