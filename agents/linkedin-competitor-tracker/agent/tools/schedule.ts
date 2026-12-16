import { slackOrigin } from "@melon/agent-runtime/slack-schedules";
import { defineDynamic } from "eve/tools";
import { agentScheduleTool, scheduleTask } from "@melon/agent-runtime/schedule-tool";
import tracker from "../extension";
import { monitoring } from "../lib/monitoring";
import { coordinatorAccess } from "../lib/access";
import { audience } from "../lib/capabilities";

const schedule = agentScheduleTool(audience.schedule, session => {
  const grant = coordinatorAccess(session);
  if (!grant) throw Error("Access denied");
  return {
    report: async input => scheduleTask(await tracker.config.reports(), input, "Europe/Berlin"),
    async check(input) {
      if (["create", "update", "resume"].includes(input.action) && (!grant.notificationChannel || !grant.enabled))
        throw Error("Configure Monid and an authorized notification destination first.");
      if (input.action !== "list") {
        const origin = input.action === "create" && input.expression?.type !== "cron"
          ? slackOrigin(session, grant.notificationChannel) : undefined;
        await grant.db.changeSchedule(input, origin);
      }
      return { monitoring: monitoring(await grant.db.status(), grant) };
    },
  };
});

export default defineDynamic(({ session }) => coordinatorAccess(session) ? schedule : null);
