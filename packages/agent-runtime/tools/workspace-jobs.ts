import { defineDynamic } from "eve/tools";
import type { ScheduleClient } from "eve/schedules";
import { z } from "zod";
import { agentScheduleTool, scheduleCapability, scheduleTask } from "./schedule";
import type { ResearchAccess } from "./web/bind";

export type WorkspaceJobs = () => Promise<ScheduleClient<{ task: string; mode?: "new" | "continue" }>>;

export function workspaceJobs(options: { timezone: string; description: string }) {
  const capability = scheduleCapability({ workspace: "Manage this agent's independent work." });
  const job = {
    inputSchema: capability.inputSchema.extend({ mode: z.enum(["new", "continue"]).optional() }),
    description: [
      capability.description, options.description,
      "Use continue to resume this dashboard conversation. The default is a fresh session.",
      "Default timezone " + options.timezone + ".",
    ].join(" "),
  };
  function workspaceTool(allowed: ResearchAccess, connect: WorkspaceJobs) {
    const tool = agentScheduleTool(job, session => {
      if (!allowed(session)) throw Error("Workspace scheduling unavailable");
      return { workspace: async input => {
        // Eve appends a UUID to distinguish repeated titles. Preserve existing
        // generated names on every edit and only normalize new slugs.
        if (input.action === "create" && input.name) {
          const name = input.name.normalize("NFKD").replace(/[^a-zA-Z0-9._-]+/g, "-")
            .replace(/^[._-]+|[._-]+$/g, "").slice(0, 218) || "task";
          return scheduleTask(await connect(), { ...input, name }, options.timezone);
        }
        return scheduleTask(await connect(), input, options.timezone);
      } };
    });
    return defineDynamic(({ session }) => !session.parent && allowed(session) ? tool : null);
  }
  return { job, workspaceTool };
}
