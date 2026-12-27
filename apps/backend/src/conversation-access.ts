import type { Installation } from "@melon/agent-runtime/host";
import { sessions } from "eve/server";
import { dashboardOrigin } from "./config";
import { sql } from "./store";

export async function admitted(channel: Installation["conversations"], id: unknown, signal: AbortSignal) {
  if (typeof id !== "string" || signal.aborted) return false;
  if (!channel?.authorizeSession) return true;
  try {
    return await channel.authorizeSession(id, sql, signal) === true;
  } catch {
    return false;
  }
}

// Only called with the result of a successful, owner-checked Eve A2A dispatch.
// The dashboard independently checks the person opening the link.
export async function dashboardTurnUrl(
  entry: Installation,
  task: { contextId: string; id: string },
  requestSignal: AbortSignal,
) {
  const origin = dashboardOrigin();
  if (!origin || !entry.delegation || !task.contextId || requestSignal.aborted) return;
  const signal = AbortSignal.any([requestSignal, AbortSignal.timeout(1500)]);
  // A slow store or custom authorizer must never stall an MCP command.
  return Promise.race([
    lookupTurn(entry, task, origin, signal),
    new Promise<undefined>(done => signal.addEventListener("abort", () => done(undefined), { once: true })),
  ]);
}

async function lookupTurn(
  entry: Installation,
  task: { contextId: string; id: string },
  origin: string,
  signal: AbortSignal,
) {
  try {
    const [row] = await sql(
      "SELECT id FROM melon_channel_sessions WHERE agent=$1 AND session_id=$2 AND address IN ('MCP','A2A')",
      [entry.agent.definition.id, task.contextId],
    );
    if (!row || !await admitted(entry.conversations, task.contextId, signal) || signal.aborted) return;
    for await (const event of sessions.attach(task.contextId).stream({ follow: false, signal })) {
      if (event.type !== "delivery.consumed") continue;
      // Eve 1.20/1.21 keys A2A tasks by session and delivery. Match the actual
      // event, never the latest turn (a context can have several). If Eve's
      // encoding changes, omit the link instead of guessing a destination.
      const { deliveryId, turnId } = event.data;
      if (Buffer.from(task.contextId + "\n" + deliveryId).toString("base64url") === task.id)
        return origin + "/s/" + encodeURIComponent(String(row.id)) + "#turn-" + encodeURIComponent(turnId);
    }
  } catch {
    // An unavailable index or event stream must not fail the original command.
  }
}
