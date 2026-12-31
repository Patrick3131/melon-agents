import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { activeTurn, openInteractions, queue, session, type SessionView } from "eve/events";
import { SessionNotActiveError, type Session } from "eve/sessions";
import { localEve, workbenchMode } from "./config";
import { registerConversation, sql } from "./store";
import { readSession } from "./inspection";
import { resolveSessionAuth, type Installation } from "@melon/agent-runtime/host";

// A schedule callback has no writable session handle. Authenticate a short-lived
// request to the channel route that owns attachSession, bound to the exact body.
const wake = z.strictObject({
  agent: z.string(), conversation: z.uuid(), occurrence: z.string().min(1),
  task: z.string().min(1).max(4000), team: z.string(), user: z.string(), dm: z.string(),
  at: z.number(),
});
const workspace = z.strictObject({
  workspace: z.literal(true), agent: z.string(), occurrence: z.string().min(1),
  task: z.string().trim().min(1).max(4000), title: z.string(), at: z.number(),
  conversation: z.uuid().optional(),
});
type Wake = z.infer<typeof wake>;
function signature(body: string) {
  const { key } = localEve();
  if (!key || key.length < 32) throw Error("No internal session key");
  return createHmac("sha256", key).update("scheduled-wake/").update(body).digest("hex");
}

export function sendWorkspaceWake(input: Omit<z.infer<typeof workspace>, "at" | "workspace">) {
  return sendWake({ ...input, workspace: true });
}

export async function sendWake(input: Omit<Wake,"at"> | Omit<z.infer<typeof workspace>, "at">) {
  const body = JSON.stringify({ ...input, at: Date.now() });
  const result = await fetch(localEve().origin + "/api/scheduled-wake", {
    method: "POST", body, headers: { authorization: "Bearer wake." + signature(body), "content-type": "application/json" },
    redirect: "error", signal: AbortSignal.timeout(30000),
  });
  if (!result.ok) throw Error("Could not confirm scheduled delivery");
  return z.object({ deliveryId: z.string() }).parse(await result.json());
}

export function eligibleAddress(address: string, team: string, user: string, dm?: string) {
  if (address === "dashboard") return true;
  const [workspace, channel, thread, owner, extra] = address.split("/");
  return extra === undefined && workspace === team && user === owner && /^D[A-Z0-9]+$/.test(channel ?? "") &&
    (!dm || dm === channel) && /^\d{10}\.\d{1,9}$/.test(thread ?? "");
}

export function wakeBlocked(view: SessionView) {
  if (session(view).status !== "open") return "expired";
  if (openInteractions(view).length || activeTurn(view) || queue(view).length) return "busy";
}

export async function acceptWake(request: Request, attach: (id: string) => Session, installations: Installation[], from?: (address: string) => Pick<Session, "send">) {
  const deny = () => new Response(null, {status: 404});
  const body = await request.text();
  const token = request.headers.get("authorization")?.match(/^Bearer wake\.([a-f0-9]{64})$/)?.[1];
  if (!token || workbenchMode() !== "local" ||
      !timingSafeEqual(Buffer.from(token), Buffer.from(signature(body)))) return deny();
  const parsed = JSON.parse(body);
  const job = workspace.safeParse(parsed);
  if (job.success && from) {
    const { agent, occurrence, task, title, conversation, at } = job.data;
    const entry = installations.find(item => item.agent.definition.id === agent);
    const mount = entry?.agent.eve?.mount;
    if (!mount || !entry?.workspaceSchedules || !entry.conversations?.dashboardChat ||
        Math.abs(Date.now() - at) > 60000) return deny();
    const [existing] = await sql("SELECT delivery FROM melon_schedule_sessions WHERE agent=$1 AND occurrence=$2", [agent, occurrence]);
    if (existing) return Response.json({ deliveryId: existing.delivery });
    const [prior] = conversation ? await sql(
      "SELECT session_id FROM melon_channel_sessions WHERE id=$1 AND agent=$2 AND address='dashboard'", [conversation, agent],
    ) : [];
    if (conversation) {
      const { authorizeSession, canContinueSchedule } = entry.conversations;
      const id = prior?.session_id;
      if (typeof id !== "string" ||
          (canContinueSchedule && !await canContinueSchedule(id, sql, request.signal)) ||
          (authorizeSession && !await authorizeSession(id, sql, request.signal))) return deny();
    }
    const target = prior ? attach(String(prior.session_id)) : from("dashboard/" + mount + "/workspace-" + occurrence);
    const auth = await resolveSessionAuth(entry, {
      authenticator: "workspace-schedule", principalId: "workspace/" + mount, principalType: "service",
      attributes: { melonMount: mount, address: "dashboard", occurrence },
    }, request.signal, prior ? { id: String(prior.session_id), query: sql } : undefined);
    if (!auth) return deny();
    const receipt = await target.send(task, {
      turnPolicy: "queue", idempotencyKey: "workspace/" + occurrence, auth,
    });
    await registerScheduledChat(agent, occurrence, title, "dashboard", receipt);
    return Response.json({ deliveryId: receipt.deliveryId });
  }
  const input = wake.safeParse(parsed);
  if (!input.success || Math.abs(Date.now() - input.data.at) > 60000) return deny();
  const { agent, conversation, occurrence, task, team, dm, user } = input.data;
  const installation = installations.find(i => i.agent.definition.id === agent);
  const mount = installation?.agent.eve?.mount;
  const cfg = installation?.slack?.();
  const channel = installation?.conversations;
  const skip = (reason: string) => Response.json({ deliveryId: "skipped:" + reason });
  if (!mount || !channel?.ownerSchedules || !cfg || cfg.users === "channel" ||
      cfg.team !== team || cfg.users.length !== 1 || cfg.users[0] !== user ||
      installation.scheduling?.state !== "ready") return skip("access");
  const [row] = await sql("SELECT * FROM melon_channel_sessions WHERE id=$1 AND agent=$2", [conversation, agent]);
  const address = String(row?.address);
  if (!row || !eligibleAddress(address, team, user, dm) ||
      !(address === "dashboard" ? channel.dashboardChat : channel.describe?.(address))) return skip("access");
  const [previous] = await sql("SELECT delivery FROM melon_schedule_sessions WHERE agent=$1 AND occurrence=$2 AND conversation=$3",
    [agent, occurrence, conversation]);
  if (previous) return Response.json({ deliveryId: previous.delivery });
  const id = String(row.session_id);
  if (channel.canContinueSchedule && !await channel.canContinueSchedule(id, sql, request.signal))
    return skip("access");
  try {
    const snapshot = await readSession(id, AbortSignal.timeout(10000));
    if (!snapshot) return skip("expired");
    const reason = wakeBlocked(snapshot.view);
    if (reason) return skip(reason);
    const auth = await resolveSessionAuth(installation, {
      authenticator: "scheduled-wake", principalId: "scheduled-wake/" + mount, principalType: "service",
      attributes: { melonMount: mount, ownerSchedule: "true", address, team_id: team, user_id: user, channel_id: dm },
    }, request.signal, { id, query: sql });
    if (!auth) return skip("access");
    const receipt = await attach(id).send(task, {
      turnPolicy: "queue", idempotencyKey: "schedule/" + occurrence, auth,
    });
    return Response.json({ deliveryId: receipt.deliveryId });
  } catch (error) {
    if (error instanceof SessionNotActiveError) return skip("expired");
    throw error;
  }
}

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
