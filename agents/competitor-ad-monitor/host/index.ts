import { layout } from "../agent/lib/workspace";
import { briefSource } from "./eve/brief";
import { results, monitorStatus } from "./results";
import { documentAccess, workspaceAudience } from "./access";
import { assignment } from "@melon/agent-runtime/inspection";
import type { Installation } from "@melon/agent-runtime/host";
import { slackConversations } from "@melon/agent-runtime/slack";
import { adwatchConfig, toolLabels } from "../config";
import agent from "../definition";

export const installation: Installation = {
  agent,
  results,
  status: monitorStatus,
  scheduling: { state: "checks_only" },
  access: documentAccess,
  layout,
  get sharedWorkspace() {
    return {
      id: "shared",
      knowledge: [briefSource],
      label: "Competitive intelligence · Shared team files",
      audience: workspaceAudience(),
    };
  },
  slack: adwatchConfig,
  conversations: {
    ...slackConversations(adwatchConfig, "adwatch"),
    dashboardChat: true,
    assignment,
    toolLabels,
  },
};
