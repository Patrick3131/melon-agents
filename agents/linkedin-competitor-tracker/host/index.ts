import { results, status } from "./results";
import { assignment } from "@melon/agent-runtime/inspection";
import { sharedWorkspace } from "./focus";
import type { Installation } from "@melon/agent-runtime/host";
import { slackConversations } from "@melon/agent-runtime/slack";
import { trackerConfig, toolLabels } from "../config";
import agent from "../definition";

export const installation: Installation = {
  agent,
  scheduleTool: "tracker_reports",
  get scheduling() {
    return trackerConfig().team
      ? { state: "ready" as const }
      : { state: "setup_required" as const, message: "Connect a Slack workspace to schedule reports." };
  },
  sharedWorkspace,
  results,
  status,
  slack: trackerConfig,
  conversations: {
    toolLabels,
    ...slackConversations(trackerConfig, "tracker"),
    dashboardChat: true,
    assignment,
  },
};
