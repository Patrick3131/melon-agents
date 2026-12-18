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
  layout: `Consult focus for the confirmed team brief. Files here are collaborative notes. Keep a short map in CONTEXT.md.
When a decision matters, record why in strategy.md or a relevant competitor note. Cite dated ad links or run IDs, flag uncertainty and say what would change your mind. Check results for the live watchlist.
Use reports/ for deeper work and scripts/ for reusable variants as needed. Review editable scripts before reuse. Pass fresh export paths as arguments. Keep raw datasets in private scratch.`,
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
