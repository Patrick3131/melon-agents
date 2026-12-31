import { resolveSessionAuth, workspaceResources, type ResolveConversation } from "@melon/agent-runtime/host";
import { eligibleAddress } from "./scheduled-wake";
import { scheduledOutcome } from "./scheduled-outcome";
import { activityContent } from "./activity-content";
import { z } from "zod";
import { conversationEvents } from "./conversation-events";
import type { Session } from "eve/sessions";
import { sessions } from "eve/server";
import { dashboardHistory, chatMessages } from "./dashboard-history";
import { activityPart, activityStream, leadActivity, readSession, metrics, inspectActivity, toolDetails } from "./inspection";
import { operatorId, operatorPrefix, isOperator, participantText } from "./speaker";
import { visibleTool, activityPayload } from "@melon/agent-contract/eve-events";
import { localToolName, toolLabel } from "@melon/agent-runtime/inspection";
import { activeTurn, calls, deliveries, position, turns } from "eve/events";
import { type ResultQuery, resultPage, type ScheduleRun, validateResults, redact, type ChannelConversation, type InspectedConversation } from "@melon/agent-contract";
import { installations } from "./installation";
import { registerConversation, sql } from "./store";
import { operator } from "./operator";
import { documents } from "./workspace/documents";
import { admitted } from "./conversation-access";

function resolve(row: Record<string, unknown>) {
  const installation = installations.find(
    (i) => i.agent.definition.id === row.agent,
  );
  if (!installation) return;
  const channel = installation.conversations ?? {};
  const parse = (text: string) => text;
  if (row.address === "MCP" || row.address === "A2A") {
    if (!installation.delegation) return;
    const info: ChannelConversation = { source: row.address, label: row.address + " conversation", readOnly: true };
    return { installation, channel, parse, info };
  }
  if (row.address === "dashboard") {
    if (!channel.dashboardChat) return;
    const info: ChannelConversation = { source: "Dashboard", label: "Dashboard chat" };
    return { installation, channel, parse, info };
  }
  const info = channel.describe?.(String(row.address));
  if (info && channel.participantText) return { installation, channel, parse: channel.participantText, info };
}

/** The feed projects only text already indexed by the channel. Keep the
 * same per-session checks as the transcript, even for read-only channels. */
export async function visibleChannel(request: Request, row: Record<string, unknown>) {
  if (operator(request) !== "local") return;
  const entry = resolve(row);
  if (!entry || !await admitted(entry.channel, row.session_id, request.signal)) return;
  if (row.origin === "channel" && !row.subject) cacheSubjects([{ row, parse: entry.parse }], request.signal);
  return entry.info;
}

// Cache only a redacted subject. Never use scheduled instructions as a title.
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
      if (event.type === "delivery.admitted" && event.data.source && "scheduleId" in event.data.source && event.data.source.scheduleId) return;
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

let fillingSubjects = false;

export async function channelList(request: Request, agentId: string) {
  if (operator(request) !== "local") return [];
  const rows = await sql(
    `SELECT c.*, (SELECT title FROM melon_schedule_sessions s WHERE s.conversation=c.id AND s.agent=c.agent ORDER BY s.occurrence LIMIT 1) AS title
     FROM melon_channel_sessions c WHERE agent=$1 ORDER BY updated DESC`,
    [agentId],
  );
  const candidates = rows
    .flatMap((row) => {
      const entry = resolve(row);
      return entry ? [{ row, ...entry }] : [];
    });
  const visible: typeof candidates = [];
  for (let i=0; i<candidates.length; i+=8) {
    const group = candidates.slice(i,i+8);
    const allowed = await Promise.all(group.map(({channel, row}) => admitted(channel, row.session_id, request.signal)));
    visible.push(...group.filter((_, n) => allowed[n]));
  }
  cacheSubjects(visible, request.signal);
  return visible.map(({row, info}) => ({
    id: String(row.id), conversationId: String(row.id), agentId,
    source: info.source, scheduled: !!row.title || info.scheduled, label: info.label,
    subject: String(row.subject || row.title || info.label), createdAt: String(row.updated),
  }));
}

// Return summaries immediately and let the next refresh pick up bounded,
// redacted backfills for authorized channels missing their opening subject.
function cacheSubjects(visible: { row: Record<string, unknown>; parse: (text: string) => string | undefined }[], requestSignal: AbortSignal) {
  if (!fillingSubjects && !requestSignal.aborted) {
    const missing = visible.filter(({row}) => !row.subject && !row.title).slice(0, 6);
    if (missing.length) {
      const signal = AbortSignal.timeout(2500);
      fillingSubjects = true;
      void Promise.allSettled(missing.map(async ({row, parse}) => {
        const title = await openingSubject(String(row.session_id), parse, signal);
        if (title) await sql("UPDATE melon_channel_sessions SET subject=$1 WHERE id=$2 AND subject IS NULL", [title, String(row.id)]);
      })).finally(() => { fillingSubjects = false; });
    }
  }
}

export async function sharedResults(request: Request, agentId: string) {
  if (operator(request) !== "local") return;
  const entry = installations.find(i => i.agent.definition.id === agentId);
  if (!entry?.results && !entry?.resources) return;
  const headers = { "cache-control": "private, no-store" };
  try {
    const audience = entry.sharedWorkspace?.audience;
    const store = documents(async () => audience && operator(request) === "local"
      ? { agent: agentId, audience, author: "dashboard", writable: false } : null);
    // Resolve each contributing session against the viewer's current grants.
    const grants = new Map<string, ReturnType<ResolveConversation>>();
    const resolveSource: ResolveConversation = (agent, session) => {
      const key = JSON.stringify([agent, session]);
      if (!grants.has(key)) grants.set(key, (async () => {
        const [row] = await sql(
          `SELECT c.id, c.agent, c.address, EXISTS (
             SELECT 1 FROM melon_schedule_sessions s WHERE s.agent=c.agent AND s.conversation=c.id
           ) AS scheduled FROM melon_channel_sessions c
           WHERE c.agent=$1 AND c.session_id=$2 AND c.address IN ('dashboard','MCP','A2A')`,
          [agent, session],
        );
        const target = row && resolve(row);
        if (!target) return;
        if (!await admitted(target.channel, session, request.signal)) return;
        const readOnly = target.info.readOnly || target.info.scheduled || !!row.scheduled;
        return { conversationId: String(row.id), readOnly };
      })());
      return grants.get(key)!;
    };
    const index = workspaceResources(entry.resources);
    const params = new URL(request.url).searchParams;
    const requested = params.get("resource");
    const id = requested ?? index?.[0]?.id;
    if (index && !index.some(r => r.id === id)) return;
    const reader = entry.resources?.find(r => r.id === id);
    const page = params.has("page") ? Number(params.get("page")) : undefined;
    if (page !== undefined && (!Number.isSafeInteger(page) || page < 0))
      return Response.json({ error: "Invalid page" }, { status: 400, headers });
    const query: ResultQuery = {
      page,
      search: params.get("search") ?? undefined,
      record: params.get("record") ?? undefined,
      sort: params.has("sort") ? {
        column: params.get("sort")!, direction: params.get("direction") === "desc" ? "desc" : "asc",
      } : undefined,
      date: params.has("date") ? {
        column: params.get("date")!,
        from: params.has("from") ? Number(params.get("from")) : undefined,
        until: params.has("until") ? Number(params.get("until")) : undefined,
      } : undefined,
    };
    const tables = reader?.query ? [await reader.query(query, resolveSource)]
      : validateResults(reader ? [await reader.read(resolveSource)]
        : await entry.results!(sql, audience ? { list: store.names } : undefined, resolveSource))
        .map(table => resultPage(table, query));
    if (reader && (tables[0]?.id !== id || reader.available?.() === false)) return;
    const visible = validateResults(tables).map(table => table.recipients ? {
      ...table,
      recipients: table.recipients.filter(recipient => installations.some(i =>
        i.agent.definition.id === recipient.id && i.agent.eve?.mount && i.conversations?.dashboardChat)),
    } : table);
    return Response.json(visible, { headers });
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
    if (typeof sessionId !== "string" || !await admitted(channel, sessionId, request.signal)) return;
    const started = performance.now();
    const snapshot = await dashboardHistory(sessionId, signal);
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
      const options: Parameters<typeof inspectActivity>[2] = {
        ...channel,
        mount: installation?.agent.eve?.mount,
        roleDescription: name => installation?.agent.eve?.subagents?.[name]?.description ??
          installation?.agent.definition.roles?.find(role => role.id === name)?.description,
        participantText: entry?.parse ?? ((text) => text),
      };
      const url = new URL(request.url);
      const timing = "history;dur=" + Math.round(performance.now() - started);
      if (url.searchParams.get("summary") === "lead")
        return Response.json({ ...leadActivity(snapshot, options), agentId: row?.agent }, { headers: { ...headers, "server-timing": timing } });
      if (url.searchParams.get("summary") === "1") {
        const response = activityStream(sessionId, snapshot, options,
          AbortSignal.any([request.signal, AbortSignal.timeout(60000)]));
        response.headers.set("server-timing", timing);
        return response;
      }
      const content = url.searchParams.has("part")
        ? await activityPart(sessionId, snapshot, options, signal, url)
        : activityContent(await inspectActivity(sessionId, snapshot, options, signal), url);
      return content ? Response.json(content, { headers }) :
        Response.json({ error: "Content unavailable" }, { status: 410, headers });
    }
    if (!row || !entry) return;
    const { view } = snapshot;
    const messages = chatMessages(snapshot);
    const slack = installation?.slack?.();
    const canSchedule = channel.ownerSchedules && installation?.scheduling?.state === "ready" &&
      slack?.team && slack.users !== "channel" && slack.users.length === 1;
    const result: InspectedConversation = {
      scheduleDestination: canSchedule && slack && slack.users !== "channel"
        ? eligibleAddress(String(row.address), slack.team!, slack.users[0]!)
          ? row.address === "dashboard" ? "Dashboard" : "Slack DM" : "new"
        : undefined,
      ...entry.info,
      workspaceView: entry.installation.sharedWorkspace?.id,
      agentId: String(row.agent),
      position: position(view),
      busy: !!activeTurn(view),
      control: entry.info.scheduled || entry.info.readOnly ? undefined : turnControl(view),
      messages: [],
      metrics: metrics(snapshot),
    };
    // Eve projects a consumed delivery as a user message with this ID.
    const inputs = new Map(deliveries(view).map(d => [d.deliveryId + ":user", d]));
    const tools = new Map(calls(view).filter(visibleTool).map(call => [call.callId, call]));
    for (const message of messages) {
      const input = inputs.get(message.id);
      if (message.metadata?.imported || (input?.source && "scheduleId" in input.source && input.source.scheduleId)) continue;
      const sender = input?.principal;
      if (sender?.type === "service" && sender.id === "scheduled-wake/" + installation?.agent.eve?.mount) continue;
      const participant = message.role === "user";
      for (const part of message.parts) {
        if (part.type === "tool" && !participant) {
          const call = tools.get(part.callId);
          if (!call || !visibleTool(part)) continue;
          const name = localToolName(call.name, entry.installation.agent.eve?.mount);
          const label = toolLabel(call.name, entry.installation.agent.eve?.mount, entry.channel.toolLabels)
            ?? name.replaceAll("_", " ");
          const { input, output } = activityPayload(call);
          const turnId = message.metadata?.turnId;
          if (call.kind === "agent" && entry.channel.assignment) {
            const details = toolDetails(name, input, output, entry.channel, "agent");
            if (details?.request) {
              const role = entry.installation.agent.eve?.subagents?.[name];
              result.messages.push({ author: "agent", text: "", turnId,
                assignment: { name: role?.name ?? label, question: details.request.slice(0, 2400),
                  answer: details.result?.slice(0, 4000), state: call.state } });
              continue;
            }
          }
          const recordLink = call.state === "completed" && call.kind === "tool" && !call.inputRef?.withheld && !call.outputRef?.withheld
            ? entry.channel.recordLink?.(name, input, output) : undefined;
          if (recordLink && workspaceResources(entry.installation.resources)?.some(r => r.id === recordLink.resource)) {
            result.messages.push({ author: "agent", text: "", turnId, recordLink });
            continue;
          }
          if (entry.info.source !== "Dashboard") continue;
          // Reuse only the installation's display summary. Raw Eve inputs, outputs
          // and failure details stay off the chat transport.
          let summary: string | undefined;
          if (call.state === "completed" && call.kind === "tool" && entry.channel.tool) {
            summary = entry.channel.tool(name, input, output)?.summary;
          }
          result.messages.push({
            author: "agent", text: "",
            tool: { name, label, state: call.state,
              serviceId: entry.installation.connections?.serviceForAction?.(call.name),
              summary: summary && String(redact(summary)).slice(0, 120) },
          });
          continue;
        }
        if (part.type !== "text") continue;
        const text = participant
          ? participantText(entry.parse, part.text, sender)
          : part.text;
        if (text?.trim())
          result.messages.push({
            turnId: message.metadata?.turnId,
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

const message = z.object({ turnPolicy: z.enum(["queue","steer"]).optional(), scheduleMode: z.enum(["continue", "new"]).optional(), text: z.string().trim().min(1).max(8000), key: z.uuid() });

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
  const auth = await resolveSessionAuth(entry, operatorAuth(mount, "dashboard"), request.signal);
  if (!auth)
    return Response.json({ error: "Chat assignment unavailable. Check the connection before retrying." }, { status: 409 });
  const receipt = await from("dashboard/" + mount + "/" + key).send(operatorPrefix + text, {
    auth, idempotencyKey: key,
  });
  const id = await registerConversation(agentId, receipt.sessionId, "dashboard");
  await sql("UPDATE melon_channel_sessions SET subject=$1 WHERE id=$2 AND subject IS NULL",
    [String(redact(text)).replace(/\s+/g, " ").slice(0, 100), id]);
  return Response.json({ id }, { status: 202 });
}

export async function controlChannel(request: Request, id: string, attach: (id: string) => Session) {
  const missing = () => new Response(null, { status: 404 });
  if (operator(request) !== "local") return missing();
  const [row] = await sql("SELECT * FROM melon_channel_sessions WHERE id=$1", [id]);
  const entry = row && resolve(row);
  if (!row || !entry || entry.info.scheduled || entry.info.readOnly || typeof row.session_id !== "string") return missing();
  if (!await admitted(entry.channel, row.session_id, request.signal)) return missing();
  const url = new URL(request.url);
  const mount = entry.installation.agent.eve?.mount;
  if (!mount) return missing();
  const auth = operatorAuth(mount, String(row.address));
  if (url.searchParams.get("action") === "send") {
    const input = message.safeParse(await request.json().catch(() => null));
    if (!input.success) return Response.json({ error: "Invalid message" }, { status: 400 });
    const { key, text } = input.data;
    const admittedAuth = await resolveSessionAuth(entry.installation, auth, request.signal, { id: row.session_id, query: sql });
    if (!admittedAuth) return missing();
    const scheduleMode = input.data.scheduleMode;
    await attach(row.session_id).send(operatorPrefix + text, {
      turnPolicy: input.data.turnPolicy ?? "queue",
      auth: { ...admittedAuth, attributes: { ...admittedAuth.attributes, ...(scheduleMode ? { scheduleMode } : {}) } },
      idempotencyKey: key,
    });
    await sql("UPDATE melon_channel_sessions SET updated=$1 WHERE id=$2", [new Date().toISOString(), id]);
    return Response.json({ accepted: true }, { status: 202 });
  }
  const snapshot = await readSession(row.session_id, request.signal);
  if (!snapshot) return missing();
  if (url.searchParams.get("action") === "remove-chat") {
    if (!entry.installation.allowChatRemoval) return missing();
    const input = await request.json().catch(() => null);
    if (input?.conversationId !== id || row.address !== "dashboard" || activeTurn(snapshot.view))
      return Response.json({ error: "Conversation unavailable or active" }, { status: 409 });
    const removed = await sql(
      "DELETE FROM melon_channel_sessions WHERE id=$1 AND session_id=$2 AND updated=$3 AND address='dashboard' AND NOT EXISTS (SELECT 1 FROM melon_schedule_sessions WHERE conversation=$1) RETURNING id",
      [id, row.session_id, String(row.updated)],
    );
    return Response.json({ removed: !!removed.length }, { status: removed.length ? 200 : 409 });
  }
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
    `SELECT c.*, s.occurrence, s.delivery, s.title FROM melon_schedule_sessions s
     JOIN melon_channel_sessions c ON c.id=s.conversation AND c.agent=s.agent
     WHERE c.agent=$1 AND s.occurrence IN (${ids})`,
    [agent, ...history.map(run => run.id)],
  );
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(5000)]);
  for (const run of history) run.name = run.name.replace(/--[a-f0-9-]{36}$/i, "");
  const groups = Map.groupBy(rows, row => String(row.session_id));
  for (const [id, occurrences] of groups) {
    const entry = resolve(occurrences[0]!);
    if (!entry || !await admitted(entry.channel, id, request.signal)) continue;
    const snapshot = signal.aborted ? undefined : await readSession(id, signal).catch(() => undefined);
    for (const row of occurrences) {
      const run = history.find(r => r.id === row.occurrence);
      if (!run) continue;
      run.conversationId = String(row.id);
      run.name = String(row.title || run.name);
      run.externalUrl = entry.info.externalUrl;
      if (String(row.delivery).startsWith("skipped:")) {
        run.outcome = "failed";
        run.issues = [{ message: row.delivery === "skipped:busy" ? "Chat was busy or awaiting input. This run was skipped." :
          "Chat expired or access changed. Create a new schedule from an available chat." }];
      } else if (snapshot) Object.assign(run, scheduledOutcome(snapshot.view, String(row.delivery)));
      else if (Date.now() - run.ranAt > 15000) run.outcome = "unavailable";
    }
  }
}
