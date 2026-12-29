import { defineSchedule, schedules, type ScheduleHandlerArgs, type ScheduleClient } from "eve/schedules";
import { sqlSchedules } from "@melon/agent-runtime/schedule-provider";
import { createHmac, timingSafeEqual } from "node:crypto";
import { workspaceSchedules } from "@melon/agent-runtime/workspace-schedules";
import type { Installation } from "@melon/agent-runtime/host";
import { scheduleAdapter } from "@melon/agent-runtime/schedule-adapter";
import { localEve, workbenchMode } from "./config";
import { sendWorkspaceWake } from "./scheduled-wake";
import { sql } from "./store";

// Eve's fixed cron context lacks the compiled session agent needed by
// target.deliver. Invoke a registered tool in Eve's compiled context on loopback.
function signature(id: string) {
  const { key } = localEve();
  if (!key || key.length < 32) throw Error("No internal session key");
  return createHmac("sha256", key)
    .update("workbench/schedules/" + id)
    .digest("hex");
}

export function clockRequest(request: Request, id: string) {
  const token = request.headers.get("authorization")?.match(/^Bearer clock\.([a-f0-9]{64})$/)?.[1];
  return !!token && timingSafeEqual(Buffer.from(token), Buffer.from(signature(id)));
}

async function dispatchDue(id: string, workspace = false) {
  const response = await fetch(localEve().origin + "/api/schedules/" + encodeURIComponent(id) + (workspace ? "?workspace=1" : ""), {
    method: "POST",
    headers: { authorization: "Bearer clock." + signature(workspace ? id + "/workspace" : id) },
    redirect: "error",
    signal: AbortSignal.timeout(60000),
  });
  if (!response.ok) throw Error("Schedule dispatch unavailable");
}

// Each installation registers this fixed Eve clock in its schedules directory.
export function scheduleClock<T>(options: {
  agentId: string;
  workspace?: boolean;
  provider: ReturnType<typeof sqlSchedules>;
  connect: () => Promise<ScheduleClient<T>>;
  enabled: () => boolean;
  run?: (ctx: ScheduleHandlerArgs) => Promise<void>;
}) {
  return defineSchedule({
    cron: "* * * * *",
    timezone: "UTC",
    async run(ctx) {
      if (!options.enabled()) return;
      ctx.waitUntil(
        options.provider
          .hasDue(async () => (await options.connect()).list({ limit: 1 }))
          .then((due) => (due ? dispatchDue(options.agentId, options.workspace) : undefined)),
      );
      if (options.run) ctx.waitUntil(options.run(ctx));
    },
  });
}

export { registerScheduledChat, eligibleAddress, sendWake, sendWorkspaceWake } from "./scheduled-wake";

// An existing conversation retains its own address, permissions and title.
export async function linkWake(agent: string, conversation: string, occurrence: string, delivery: string, title: string) {
  const inserted = await sql(
    `INSERT INTO melon_schedule_sessions(agent, occurrence, conversation, delivery, title)
     VALUES ($1,$2,$3,$4,$5) ON CONFLICT(agent, occurrence) DO NOTHING RETURNING occurrence`,
    [agent, occurrence, conversation, delivery, title.replace(/--[a-f0-9-]{36}$/i, "")],
  );
  if (inserted.length && !delivery.startsWith("skipped:"))
    await sql("UPDATE melon_channel_sessions SET updated=$1 WHERE id=$2 AND agent=$3", [new Date().toISOString(), conversation, agent]);
}

// Eve still needs separate static schedule, clock and tool entrypoints. One
// registration binds all three to the same agent, provider and access resolver.
export function registerWorkspaceJobs(options: {
  agent: string;
  mount: string;
  allow: Parameters<typeof workspaceSchedules>[0]["allow"];
  canContinueSchedule?: NonNullable<Installation["conversations"]>["canContinueSchedule"];
  instructions?: string;
}) {
  const { agent, mount, allow, instructions } = options;
  const jobs = sqlSchedules(sql);
  const id = mount + "-jobs";
  const adapter = mount + "_jobs";
  const definition = workspaceSchedules({
    id, mount, clock: id + "-clock", adapter, provider: jobs.provider, allow,
    async conversation(session) {
      const [row] = await sql("SELECT id FROM melon_channel_sessions WHERE agent=$1 AND session_id=$2 AND address='dashboard'", [agent, session.id]);
      if (typeof row?.id !== "string") return;
      const eligible = options.canContinueSchedule;
      if (eligible && !await eligible(session.id, sql, AbortSignal.timeout(5000))) return;
      return row.id;
    },
    deliver: input => sendWorkspaceWake({
      ...input, agent,
      task: instructions ? instructions + "\n" + input.task : input.task,
    }),
  });
  const connect = () => schedules(definition);
  return {
    definition,
    clock: scheduleClock({
      agentId: agent, workspace: true, provider: jobs, connect,
      enabled: () => workbenchMode() === "local",
    }),
    tool: scheduleAdapter(adapter, connect, jobs),
  };
}
