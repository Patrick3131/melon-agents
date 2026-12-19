import { activityContent } from "./activity-content";
import { z } from "zod";
import { conversationEvents } from "./conversation-events";
import type { Session } from "eve/sessions";
import { sessions } from "eve/server";
import { readSession, metrics, inspectActivity } from "./inspection";
import { operatorId, operatorPrefix, isOperator, participantText } from "./speaker";
import { visibleTool, activityPayload } from "@melon/agent-contract/eve-events";
import { toolLabel } from "@melon/agent-runtime/inspection";
import { activeTurn, calls, deliveries, position, turns } from "eve/events";
import { type ScheduleRun, validateResults, redact, type ChannelConversation, type InspectedConversation } from "@melon/agent-contract";
import { installations } from "./installation";
import { registerConversation, sql } from "./store";
import { operator } from "./operator";
import { documents } from "./workspace/documents";

function resolve(row: Record<string, unknown>) {
  const installation = installations.find(
    (i) => i.agent.definition.id === row.agent,
  );
  if (installation?.delegation && (row.address === "MCP" || row.address === "A2A")) {
    const parse = (text: string) => text;
    const info: ChannelConversation = { source: row.address, label: row.address + " conversation", readOnly: true };
    return { installation, parse, info,
      channel: installation.conversations ?? { participantText: parse, identify: () => undefined, describe: () => undefined } };
  }
  const channel = installation?.conversations;
  const info = row.address === "dashboard" && channel?.dashboardChat
    ? { source: "Dashboard", label: "Dashboard chat" }
    : channel?.describe(String(row.address));
  if (channel && info) return { channel, info, installation,
    parse: row.address === "dashboard" ? (text: string) => text : channel.participantText,
  };
}

// Read just the opening request. Keep previews out of storage and bound the
// work on a cold list, regardless of how many sessions have accumulated.
async function openingSubject(
  sessionId: string,
  parse: (text: string) => string | undefined,
  signal: AbortSignal,
) {
  try {
    let remaining = 12;
    const senders = new Map<string, Parameters<typeof isOperator>[0]>();
    for await (const event of sessions
      .attach(sessionId)
      .stream({ follow: false, signal })) {
      if (event.type === "delivery.admitted") senders.set(event.data.deliveryId, event.data.principal);
      if (event.type === "delivery.consumed") {
        for (const part of event.data.parts) {
          if (part.kind !== "text") continue;
          const text = participantText(parse, part.text, senders.get(event.data.deliveryId))?.trim();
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
    `SELECT c.*, (SELECT title FROM melon_schedule_sessions s WHERE s.conversation=c.id AND s.agent=c.agent LIMIT 1) AS title
     FROM melon_channel_sessions c WHERE agent=$1 ORDER BY updated DESC`,
    [agentId],
  );
  const visible = rows
    .flatMap((row) => {
      const entry = resolve(row);
      return entry ? [{ row, ...entry }] : [];
    });
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(800)]);
  return Promise.all(
    [...visible.filter(v => !v.info.scheduled).slice(0, 200),
     ...visible.filter(v => v.info.scheduled).slice(0, 50)].map(async ({ row, info, parse }, index) => {
      const id = String(row.id);
      const subject =
        info.scheduled ? String(row.title || info.label) : index < 12
          ? await openingSubject(
              String(row.session_id),
              parse,
              signal,
            )
          : undefined;
      return {
        id,
        conversationId: id,
        agentId,
        source: info.source,
        scheduled: info.scheduled,
        label: info.label,
        subject: subject || info.label,
        createdAt: String(row.updated),
      };
    }),
  );
}

export async function sharedResults(request: Request, agentId: string) {
  if (operator(request) !== "local") return;
  const entry = installations.find(i => i.agent.definition.id === agentId);
  if (!entry?.results) return;
  const headers = { "cache-control": "private, no-store" };
  try {
    const audience = entry.sharedWorkspace?.audience;
    const store = documents(async () => audience && operator(request) === "local"
      ? { agent: agentId, audience, author: "dashboard", writable: false } : null);
    const tables = await entry.results(sql, audience ? { list: store.names } : undefined);
    return Response.json(validateResults(tables), { headers });
  } catch {
    return Response.json({ error: "Results unavailable" }, { status: 503, headers });
  }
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
  const installation = agentId
    ? installations.find((i) => i.agent.definition.id === agentId)
    : entry?.installation;
  const headers = { "cache-control": "private, no-store" };
  const channel = entry?.channel ?? installation?.conversations;
  if (!channel || (agentId && !activity)) return;
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(15000)]);
  try {
    const sessionId = agentId
      ? await channel.dashboardSession?.(id)
      : row?.session_id;
    if (typeof sessionId !== "string") return;
    const snapshot = await readSession(sessionId, signal);
    // Eve may accept a dashboard message before the first snapshot is readable.
    // The dashboard retries transient errors, but treats 410 as permanent.
    if (!snapshot && row?.address === "dashboard" && Date.now() - Date.parse(String(row.updated)) < 15_000)
      return Response.json({ error: "History pending" }, { status: 503, headers });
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
        {
          ...channel,
          mount: installation?.agent.eve?.mount,
          roleDescription: name => installation?.agent.eve?.subagents?.[name]?.description ??
            installation?.agent.definition.roles?.find(role => role.id === name)?.description,
          participantText: entry?.parse ?? ((text) => text),
        },
        signal,
      );
      const content = activityContent(report, new URL(request.url));
      return content ? Response.json(content, { headers }) :
        Response.json({ error: "Content unavailable" }, { status: 410, headers });
    }
    if (!row || !entry) return;
    const { view, messages } = snapshot;
    const result: InspectedConversation = {
      ...entry.info,
      workspaceView: entry.installation.sharedWorkspace?.id,
      agentId: String(row.agent),
      position: position(view),
      busy: !!activeTurn(view),
      control: entry.info.scheduled || entry.info.readOnly ? undefined : turnControl(view),
      messages: [],
      metrics: metrics(snapshot),
    };
    // Eve 1.16 projects a consumed delivery as a user message with this ID.
    const inputs = new Map(deliveries(view).map(d => [d.deliveryId + ":user", d]));
    const tools = new Map(calls(view).filter(visibleTool).map(call => [call.callId, call]));
    for (const message of messages) {
      const input = inputs.get(message.id);
      if (message.metadata?.imported || (input?.source && "scheduleId" in input.source && input.source.scheduleId)) continue;
      const sender = input?.principal;
      const participant = message.role === "user";
      for (const part of message.parts) {
        if (part.type === "tool" && !participant && entry.info.source === "Dashboard") {
          const call = tools.get(part.callId);
          if (!call || !visibleTool(part)) continue;
          const name = call.name.split("__").at(-1)!;
          const label = toolLabel(call.name, entry.installation.agent.eve?.mount, entry.channel.toolLabels)
            ?? name.replaceAll("_", " ");
          // Reuse only the installation's display summary. Raw Eve inputs, outputs
          // and failure details stay off the chat transport.
          let summary: string | undefined;
          if (call.state === "completed" && call.kind === "tool" && entry.channel.tool) {
            const { input, output } = activityPayload(call);
            summary = entry.channel.tool(name, input, output)?.summary;
          }
          result.messages.push({
            author: "agent", text: "",
            tool: { name, label, state: call.state, summary: summary && String(redact(summary)).slice(0, 120) },
          });
          continue;
        }
        if (part.type !== "text") continue;
        const text = participant
          ? participantText(entry.parse, part.text, sender)
          : part.text;
        if (text?.trim())
          result.messages.push({
            author: !participant ? "agent" : isOperator(sender) ? "operator" : "participant",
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

const message = z.object({ text: z.string().trim().min(1).max(8000), key: z.uuid() });

function operatorAuth(mount: string, address: string) {
  return {
    authenticator: "workbench-operator", principalId: operatorId,
    principalType: "service" as const, attributes: { address, melonMount: mount },
  };
}

type Sender = Pick<Session, "send">;

export async function startChat(request: Request, from: (address: string) => Sender) {
  const agentId = new URL(request.url).searchParams.get("agent");
  const entry = installations.find(i => i.agent.definition.id === agentId);
  const mount = entry?.agent.eve?.mount;
  if (operator(request) !== "local" || !entry?.conversations?.dashboardChat || !mount || !agentId)
    return new Response(null, { status: 404 });
  const input = message.safeParse(await request.json().catch(() => null));
  if (!input.success) return Response.json({ error: "Invalid message" }, { status: 400 });
  const { key, text } = input.data;
  const receipt = await from("dashboard/" + mount + "/" + key).send(operatorPrefix + text, {
    auth: operatorAuth(mount, "dashboard"), idempotencyKey: key,
  });
  const id = await registerConversation(agentId, receipt.sessionId, "dashboard");
  return Response.json({ id }, { status: 202 });
}

export async function controlChannel(request: Request, id: string, attach: (id: string) => Session) {
  const missing = () => new Response(null, { status: 404 });
  if (operator(request) !== "local") return missing();
  const [row] = await sql("SELECT * FROM melon_channel_sessions WHERE id=$1", [id]);
  const entry = row && resolve(row);
  if (!row || !entry || entry.info.scheduled || entry.info.readOnly || typeof row.session_id !== "string") return missing();
  const url = new URL(request.url);
  const mount = entry.installation.agent.eve?.mount;
  if (!mount) return missing();
  const auth = operatorAuth(mount, String(row.address));
  if (url.searchParams.get("action") === "send") {
    const input = message.safeParse(await request.json().catch(() => null));
    if (!input.success) return Response.json({ error: "Invalid message" }, { status: 400 });
    const { key, text } = input.data;
    await attach(row.session_id).send(operatorPrefix + text, { auth, idempotencyKey: key });
    await sql("UPDATE melon_channel_sessions SET updated=$1 WHERE id=$2", [new Date().toISOString(), id]);
    return Response.json({ accepted: true }, { status: 202 });
  }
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
      auth,
      idempotencyKey: "resume-" + turnId,
    });
  }
  return Response.json({ accepted: true }, { status: 202 });
}

export async function linkScheduledChats(request: Request, agent: string, history?: ScheduleRun[]) {
  if (!history?.length || operator(request) !== "local") return;
  const ids = history.map((_, i) => "$" + (i + 2)).join(",");
  const rows = await sql(
    `SELECT c.*, s.occurrence FROM melon_schedule_sessions s
     JOIN melon_channel_sessions c ON c.id=s.conversation AND c.agent=s.agent
     WHERE c.agent=$1 AND s.occurrence IN (${ids})`,
    [agent, ...history.map(run => run.id)],
  );
  for (const row of rows) {
    const run = history.find(r => r.id === row.occurrence);
    if (run && resolve(row)) run.conversationId = String(row.id);
  }
}
