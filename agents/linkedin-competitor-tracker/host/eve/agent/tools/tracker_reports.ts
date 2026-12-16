import { schedules } from "eve/schedules";
import { scheduleAdapter } from "@melon/agent-runtime/schedule-adapter";
import report, { reports } from "../schedules/reports";

export default scheduleAdapter("tracker_reports", () => schedules(report), reports);
