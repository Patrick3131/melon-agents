import { assignment, tool } from "./inspection";
import { slackConversations } from "@melon/agent-runtime/slack";
import { partnershipConfig, startLocal } from "./config";
import { brandPartner } from "../definition";
import { authenticate } from "./partnership-auth";
import { access, teamView, views } from "./workspace";
import { layout } from "../agent/lib/workspace";
import type { Host } from "../agent/extension";
import type { Installation } from "@melon/agent-runtime/host";

export function install(sql: Host["sql"]): Installation {
  return {
    agent: brandPartner(async (request, context) => {
      const { runPartner } = await import("./partnership");
      return runPartner(request, context, sql);
    }),
    access, views, layout,
    conversations: {
      workspaceView: teamView,
      ...slackConversations(partnershipConfig), assignment, tool,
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
    activityLabel(id) {
      const match = /^thread\/(\d{10}\.\d{1,9})$/.exec(id);
      if (match) return "Thread activity · " + new Date(Number(match[1]) * 1000).toISOString();
    },
    dev: startLocal,
    authenticate: async request => authenticate(request.headers.get("authorization")),
  };
}
