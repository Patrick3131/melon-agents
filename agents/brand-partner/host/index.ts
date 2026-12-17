import { assignment } from "@melon/agent-runtime/inspection";
import { tool } from "./inspection";
import { slackConversations } from "@melon/agent-runtime/slack";
import { partnershipConfig, toolLabels } from "../config";
import { brandPartner } from "../definition";
import { authenticate } from "./partnership-auth";
import { access, sharedWorkspace } from "./workspace";
import { layout } from "../agent/lib/workspace";
import type { Host } from "../agent/extension";
import type { Installation } from "@melon/agent-runtime/host";

export function install(sql: Host["sql"]): Installation {
  return {
    agent: brandPartner(async (request, context) => {
      const { runPartner } = await import("./partnership");
      return runPartner(request, context, sql);
    }),
    slack: partnershipConfig,
    access, sharedWorkspace, layout,
    conversations: {
      toolLabels,
      ...slackConversations(partnershipConfig, "partner"), assignment, tool,
      async dashboardSession(conversation) {
        const [row] = await sql(`SELECT w.session_id FROM partner_work w
          JOIN melon_turns t ON t.run_id=w.id
          WHERE t.conversation=$1 AND w.session_id IS NOT NULL AND t.agent=$2
          ORDER BY t.run_id LIMIT 1`, [conversation, "brand-partner"]);
        if (typeof row?.session_id !== "string") return;
        const value = row.session_id;
        return JSON.parse(value).sessionId;
      },
    },
    authenticate: async request => authenticate(request.headers.get("authorization")),
  };
}
