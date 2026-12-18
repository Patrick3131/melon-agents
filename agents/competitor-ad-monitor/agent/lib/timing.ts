import { editTiming } from "@melon/agent-runtime/schedules";
import type { ScheduleRequest } from "@melon/agent-runtime/schedule-tool";
import type { Store } from "./store";

export async function changeSchedule(
  db: Store,
  input: ScheduleRequest,
  access: { enabled: boolean; notificationChannel?: string },
) {
  if (
    input.expression &&
    (input.expression.type !== "cron" ||
      !/^([0-9]|[1-5][0-9]) ([0-9]|1[0-9]|2[0-3]) \* \* \*$/.test(input.expression.cron))
  )
    throw Error("Use one daily cron, for example 0 9 * * *");
  return db.change((s) => {
    if (["create", "update", "resume"].includes(input.action)) {
      if (!s.watches.length || !access.enabled || !access.notificationChannel)
        throw Error("Set watches, Discovery and a Slack destination first");
      s.destination = access.notificationChannel;
    }
    s.schedule = editTiming({ schedule: s.schedule }, input, "Europe/Berlin").schedule;
  });
}
