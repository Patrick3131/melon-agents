import { defineSchedule, type ScheduleHandlerArgs, type ScheduleClient } from "eve/schedules";
import type { sqlSchedules } from "@melon/agent-runtime/schedule-provider";
import { createHmac, timingSafeEqual } from "node:crypto";
import { localEve, workbenchMode } from "./config";
import { registerConversation, sql } from "./store";

// Index the accepted delivery independently of collection and transport retries.
export async function registerScheduledChat(
  agent: string, occurrence: string, title: string, address: string,
  receipt: { sessionId: string; deliveryId: string },
) {
  if (workbenchMode() !== "local") return;
  for (let attempt = 0; attempt < 2; attempt++) try {
    const [existing] = await sql(
      `SELECT s.delivery,c.session_id FROM melon_schedule_sessions s
       JOIN melon_channel_sessions c ON c.agent=s.agent AND c.id=s.conversation
       WHERE s.agent=$1 AND s.occurrence=$2`, [agent, occurrence]);
    if (existing) {
      if (existing.delivery !== receipt.deliveryId || existing.session_id !== receipt.sessionId)
        console.warn("Conflicting schedule receipt", agent, occurrence);
      return;
    }
    const conversation = await registerConversation(agent, receipt.sessionId, address);
    const subject = title.replace(/--[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i, "");
    await sql(
      `INSERT INTO melon_schedule_sessions(agent, occurrence, conversation, delivery, title)
       VALUES ($1,$2,$3,$4,$5) ON CONFLICT(agent, occurrence) DO NOTHING`,
      [agent, occurrence, conversation, receipt.deliveryId, subject],
    );
    return;
  } catch {
    if (attempt) console.warn("Could not index scheduled conversation", agent, occurrence);
  }
}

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

async function dispatchDue(id: string) {
  const response = await fetch(localEve().origin + "/api/schedules/" + encodeURIComponent(id), {
    method: "POST",
    headers: { authorization: "Bearer clock." + signature(id) },
    redirect: "error",
    signal: AbortSignal.timeout(60000),
  });
  if (!response.ok) throw Error("Schedule dispatch unavailable");
}

// Each installation registers this fixed Eve clock in its schedules directory.
export function scheduleClock<T>(options: {
  agentId: string;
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
          .then((due) => (due ? dispatchDue(options.agentId) : undefined)),
      );
      if (options.run) ctx.waitUntil(options.run(ctx));
    },
  });
}

export { eligibleAddress, sendWake } from "./scheduled-wake";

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
