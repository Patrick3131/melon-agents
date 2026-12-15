import { conversationEvents } from "./conversation-events";
import type { Session } from "eve/sessions";
import { sessions } from "eve/server";
import { readSession, metrics, inspectActivity } from "./inspection";
import { activeTurn, turns } from "eve/events";
import { redact, type InspectedConversation } from "@melon/agent-contract";
import { installations } from "./installation";
import { sql } from "./store";
import { operator } from "./operator";

function resolve(row: Record<string, unknown>) {
  const installation = installations.find(
    (i) => i.agent.definition.id === row.agent,
  );
  const channel = installation?.conversations;
  const info = channel?.describe(String(row.address));
  if (channel && info) return { channel, info, installation };
}

// Read just the opening request. Keep previews out of storage and bound the
// work on a cold list, regardless of how many sessions have accumulated.
async function openingSubject(
  sessionId: string,
  participantText: (text: string) => string | undefined,
  signal: AbortSignal,
) {
  try {
    let remaining = 12;
    for await (const event of sessions
      .attach(sessionId)
      .stream({ follow: false, signal })) {
      if (event.type === "delivery.consumed") {
        for (const part of event.data.parts) {
          if (part.kind !== "text") continue;
          const text = participantText(part.text)?.trim();
          if (text)
            return String(redact(text)).replace(/\s+/g, " ").slice(0, 100);
        }
        break;
      }
      if (!--remaining) break;
    }
  } catch {
    // A missing or slow session should not hide other conversations.
  }
}

export async function channelList(request: Request, agentId: string) {
  if (operator(request) !== "local") return [];
  const rows = await sql(
    "SELECT id,agent,address,updated,session_id FROM melon_channel_sessions WHERE agent=$1 ORDER BY updated DESC",
    [agentId],
  );
  const visible = rows
    .flatMap((row) => {
      const entry = resolve(row);
      return entry ? [{ row, ...entry }] : [];
    })
    .slice(0, 200);
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(800)]);
  return Promise.all(
    visible.map(async ({ row, info, channel }, index) => {
      const id = String(row.id);
      const subject =
        index < 12
          ? await openingSubject(
              String(row.session_id),
              channel.participantText,
              signal,
            )
          : undefined;
      return {
        id,
        conversationId: id,
        agentId,
        source: info.source,
        label: info.label,
        subject: subject || info.label,
        createdAt: String(row.updated),
      };
    }),
  );
}

export async function inspectChannel(
  request: Request,
  id: string,
  agentId?: string,
) {
  if (operator(request) !== "local") return;
  const activity = new URL(request.url).searchParams.get("activity") === "1";
  const [row] = agentId
    ? []
    : await sql("SELECT * FROM melon_channel_sessions WHERE id=$1", [id]);
  const entry = row && resolve(row);
  const channel = agentId
    ? installations.find((i) => i.agent.definition.id === agentId)
        ?.conversations
    : entry?.channel;
  if (!channel || (agentId && !activity)) return;
  const headers = { "cache-control": "private, no-store" };
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(15000)]);
  try {
    const sessionId = agentId
      ? await channel.dashboardSession?.(id)
      : row?.session_id;
    if (typeof sessionId !== "string") return;
    const snapshot = await readSession(sessionId, signal);
    if (!snapshot)
      return Response.json(
        { error: "History unavailable" },
        { status: 410, headers },
      );
    if (new URL(request.url).searchParams.has("events"))
      return conversationEvents(sessionId, snapshot.view, request);
    if (activity) {
      const report = await inspectActivity(
        sessionId,
        snapshot,
        agentId ? { ...channel, participantText: (text) => text } : channel,
        signal,
      );
      return Response.json(report, { headers });
    }
    if (!row || !entry) return;
    const { view, messages } = snapshot;
    const shared = entry.channel.workspaceView;
    const workspaceView = shared && entry.installation?.views?.("local")
      .find((view) => view.id === shared)?.id;
    const result: InspectedConversation = {
      ...entry.info,
      workspaceView,
      agentId: String(row.agent),
      busy: !!activeTurn(view),
      control: turnControl(view),
      messages: [],
      metrics: metrics(snapshot),
    };
    for (const message of messages) {
      if (message.metadata?.imported) continue;
      const participant = message.role === "user";
      for (const part of message.parts) {
        if (part.type !== "text") continue;
        const text = participant
          ? entry.channel.participantText(part.text)
          : part.text;
        if (text?.trim())
          result.messages.push({
            author: participant ? "participant" : "agent",
            text: String(redact(text)),
          });
      }
    }
    return Response.json(result, { headers });
  } catch (error) {
    if (error instanceof RangeError)
      return Response.json(
        { error: "History too large" },
        { status: 413, headers },
      );
    const expired =
      error instanceof Error &&
      "status" in error &&
      [404, 410].includes(Number(error.status));
    return Response.json(
      { error: "Session history unavailable" },
      { status: expired ? 410 : 500, headers },
    );
  }
}

function turnControl(view: Parameters<typeof activeTurn>[0]) {
  const active = activeTurn(view);
  if (active) return { action: "stop" as const, turnId: active.turnId };
  const last = turns(view).at(-1);
  if (last?.outcome === "cancelled")
    return { action: "resume" as const, turnId: last.turnId };
}

export async function controlChannel(request: Request, id: string, attach: (id: string) => Session) {
  const missing = () => new Response(null, { status: 404 });
  if (operator(request) !== "local") return missing();
  const [row] = await sql("SELECT * FROM melon_channel_sessions WHERE id=$1", [id]);
  const entry = row && resolve(row);
  if (!row || !entry || typeof row.session_id !== "string") return missing();
  const url = new URL(request.url);
  const snapshot = await readSession(row.session_id, request.signal);
  if (!snapshot) return missing();
  const control = turnControl(snapshot.view);
  if (!control || url.searchParams.get("action") !== control.action ||
      url.searchParams.get("turn") !== control.turnId)
    return Response.json({ error: "This turn has changed." }, { status: 409 });
  const session = attach(row.session_id);
  const { turnId } = control;
  if (control.action === "stop") await session.cancel({ turnId });
  else {
    await session.send("The dashboard operator resumed this turn. Continue the interrupted request using the work already completed.", {
      auth: {
        authenticator: "workbench-resume", principalId: "local-operator",
        principalType: "service", attributes: { address: String(row.address) },
      },
      idempotencyKey: "resume-" + turnId,
    });
  }
  return Response.json({ accepted: true }, { status: 202 });
}
