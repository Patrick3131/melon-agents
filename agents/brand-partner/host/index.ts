import { startLocal } from "./config";
import { brandPartner } from "../definition";
import { authenticate } from "./partnership-auth";
import { access, views } from "./workspace";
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
    activityLabel(id) {
      const match = /^thread\/(\d{10}\.\d{1,9})$/.exec(id);
      if (match) return "Thread activity · " + new Date(Number(match[1]) * 1000).toISOString();
    },
    dev: startLocal,
    authenticate: async request => authenticate(request.headers.get("authorization")),
    delegates: ["research_partnership"],
  };
}
