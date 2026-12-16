import { sharedWorkspace } from "./focus";
import type { Installation } from "@melon/agent-runtime/host";
import { slackConversations } from "@melon/agent-runtime/slack";
import { trackerConfig } from "./config";
import { installationScope, monitor } from "../agent/lib/monitor";
import agent from "../definition";

export const installation: Installation = {
  agent,
  sharedWorkspace,
  slack: trackerConfig,
  async status(sql) {
    const { enabled, notify } = trackerConfig();
    const db = monitor(sql, installationScope);
    const { profiles, schedule } = await db.settings();
    const checked = await db.lastCheck();
    const state = !profiles.length
      ? "No profiles yet"
      : !enabled
        ? "Monid key missing"
        : !schedule
          ? "Manual only"
          : schedule.next === null
            ? "Paused"
            : !notify
              ? "Delivery not configured"
              : "Monitoring";
    const time = new Intl.DateTimeFormat("en-GB", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "Europe/Berlin",
    });
    return {
      title: "Shared watchlist",
      state,
      schedules: schedule
        ? [{ name: notify ? "Slack · " + notify : "No destination", ...schedule, last: checked }]
        : [],
      detail: schedule
        ? undefined
        : checked
          ? "Last check " + time.format(checked) + " Berlin time"
          : "No checks yet",
      items: profiles.map((href) => ({
        href,
        label: href.split("/").filter(Boolean).at(-1) ?? href,
        description: href.includes("/company/") ? "Company" : "Person",
      })),
    };
  },
  conversations: slackConversations(trackerConfig, "tracker"),
};
