import { activityPayload, coordinatorLabel, delegatedTurns, sessionActivityMetrics, sessionStatus, visibleTool } from "@melon/agent-contract/eve-events";
import { localToolName, toolLabel } from "@melon/agent-runtime/inspection";
import { dashboardHistory } from "./dashboard-history";
import { activityContent } from "./activity-content";
import { sessions } from "eve/server";
import { conversationOf, type SessionStreamEvent } from "eve/client";
import {
  position,
  calls,
  children,
  session,
  type SessionView,
} from "eve/events";
import {
  operatorPreview,
  inspectFailure,
  safeText,
  inspectionText,
  referenceNotice,
  type AgentInspection,
  type ActivityInspection,
  type SessionMetrics,
  type ToolInspection,
} from "@melon/agent-contract";
import type { Installation } from "@melon/agent-runtime/host";
import { configuredWindow } from "@melon/agent-runtime";

type Channel = NonNullable<Installation["conversations"]> & { mount?: string; roleDescription?: (name: string) => string | undefined };

export async function readSession(id: string, signal: AbortSignal) {
  const events: SessionStreamEvent[] = [];
  let compactions = 0;
  for await (const event of sessions
    .attach(id)
    .stream({ follow: false, signal })) {
    if (events.length >= 50000) throw new RangeError("History too large");
    if (
      event.type === "context.settled" &&
      event.data.kind === "compaction" &&
      event.data.outcome === "completed"
    )
      compactions++;
    events.push(event);
  }
  if (!events.length) return;
  const { view, messages } = conversationOf(events);
  return { view, messages, compactions };
}

/** Read the latest completed local call in a session supplied by the owning extension. */
export function lastToolOutput(mount: string, name: string) {
  return async (id: string, signal: AbortSignal) => {
    const snapshot = await readSession(id, signal);
    if (!snapshot) return;
    const call = calls(snapshot.view, { kind: "tool" }).findLast(c =>
      c.state === "completed" && localToolName(c.name, mount) === name);
    return call?.outputRef?.withheld ? undefined : call?.output;
  };
}

type Snapshot = NonNullable<Awaited<ReturnType<typeof readSession>>>;

export function metrics({
  view,
  compactions,
}: Pick<Snapshot, "view" | "compactions">): SessionMetrics {
  const counts = sessionActivityMetrics(view);
  return { ...counts, window: configuredWindow(counts.model), compactions };
}

function preview(value: unknown, length = 2400) {
  if (typeof value !== "string" || !value.trim()) return;
  const text = safeText(value);
  return text.length > length ? text.slice(0, length) + "…" : text;
}

export function toolDetails(
  name: string,
  input: unknown,
  output: unknown,
  channel: Channel,
  kind = "tool",
) {
  const args = (input ?? {}) as Record<string, unknown>;
  if (kind === "agent") {
    // Use the same assignment policy as the specialist panel. Never dump a
    // raw task envelope, which can include routing and session identifiers.
    if (typeof args.message !== "string") return;
    const task = channel.assignment?.(name, args.message, output);
    return { request: inspectionText(task?.question), result: inspectionText(task?.answer) };
  }
  const custom = channel.tool?.(name, input, output);
  if (!custom) {
    // A task envelope without an authorized assignment must stay private.
    if (typeof args.taskId === "string" && typeof args.message === "string")
      return { request: inspectionText(input, true), result: inspectionText(output) };
    return operatorPreview(name, input, output);
  }
  return { ...custom, request: inspectionText(custom.request), result: inspectionText(custom.result) };
}

function inspectTools(view: SessionView, channel: Channel, selected?: number): ToolInspection[] {
  const visible = calls(view).filter(visibleTool);
  if (selected !== undefined && !visible[selected]) return [];
  const tools = visible.map((c, index) => {
    if (selected !== undefined && selected !== index)
      return { name: localToolName(c.name, channel.mount), status: c.state } as ToolInspection;
    const name = localToolName(c.name, channel.mount);
    const { input, output } = activityPayload(c);
    const details = toolDetails(name, input, output, channel, c.kind);
    return {
      name,
      delegation: c.kind === "agent" || undefined,
      label: toolLabel(c.name, channel.mount, channel.toolLabels),
      status: c.state,
      failure: c.state === "failed" ? inspectFailure(c.error, !!details?.result && !c.outputRef?.withheld) : undefined,
      start: c.startedAt,
      end: c.endedAt,
      summary: preview(details?.summary, 120),
      request: c.inputRef?.withheld ? undefined : details?.request,
      result: c.outputRef?.withheld ? undefined : details?.result,
      inputNotice: referenceNotice(c.inputRef) ?? (c.input !== undefined && details?.request === undefined ? "Input hidden for privacy." : undefined),
      outputNotice: referenceNotice(c.outputRef) ?? (c.output !== undefined && details?.result === undefined && c.state !== "failed" ? "Output hidden for privacy." : undefined),
    };
  });
  const byId = new Map(
    visible.map((call, index) => [call.callId, tools[index]]),
  );
  const steps = new Map<ToolInspection, ToolInspection[]>();
  for (const [index, call] of visible.entries()) {
    const parent = call.parentCallId && byId.get(call.parentCallId);
    if (!parent || parent.name !== "workflow") continue;
    const list = steps.get(parent) ?? [];
    list.push(tools[index]);
    steps.set(parent, list);
  }
  for (const [workflow, list] of steps) {
    workflow.summary ??= preview(list.map((step) => step.name).join(", "), 120);
    const rows = list.map((child) =>
      [child.name, child.status, child.failure?.reason ?? child.summary]
        .filter(Boolean)
        .join(" · "),
    );
    if (!workflow.outputNotice) workflow.result ??= rows.join("\n");
  }
  return selected === undefined ? tools : tools.slice(selected, selected + 1);
}

type Projection = Pick<Snapshot, "view" | "compactions">;
type Node = { cached?: Leaf; id: string; path: string; name: string; snapshot?: Projection; parent?: { id: string; name: string; view: SessionView } };
const summaries = new WeakMap<Projection, Map<string, AgentInspection>>();

function summary(snapshot: Projection, name: string, channel: Channel) {
  const cached = summaries.get(snapshot) ?? new Map<string, AgentInspection>();
  const key = JSON.stringify([name, channel.mount, channel.toolLabels]);
  let value = cached.get(key);
  if (!value) {
    value = {
      name, ...sessionStatus(snapshot.view), metrics: metrics(snapshot), assignments: [],
      tools: calls(snapshot.view).filter(visibleTool).map(c => ({
        name: localToolName(c.name, channel.mount), status: c.state,
        label: toolLabel(c.name, channel.mount, channel.toolLabels),
        start: c.startedAt, end: c.endedAt,
        delegation: c.kind === "agent" || undefined,
        failure: c.state === "failed" ? inspectFailure(c.error) : undefined,
      })),
    };
    cached.set(key, value);
    summaries.set(snapshot, cached);
  }
  return value;
}


// Large specialist histories can evict each other from the projection cache.
// Retain only the display fields of leaves. Recheck the durable tail and
// original parent before reuse, including after a resumed conversation.
type Leaf = { agent: AgentInspection; revision: number; expires: number };
const leaves = new Map<string, Leaf>();
function leafKey(node: Node, channel: Channel) {
  return JSON.stringify([node.parent?.id, node.id, node.name, channel.mount, channel.toolLabels]);
}

export async function unchangedTail(id: string, revision: number, signal: AbortSignal,
  tail = (key: string) => sessions.attach(key).stream({ startIndex: -1, signal, follow: false })) {
  let last: number | undefined;
  for await (const event of tail(id)) last = event.meta?.position?.line;
  signal.throwIfAborted();
  return last === revision - 1;
}

export function leadActivity(root: Projection, channel: Channel) {
  return { path: "0", revision: position(root.view), agent: summary(root, coordinatorLabel, channel),
    specialists: children(root.view).length };
}

async function* walkActivity(
  rootId: string,
  root: Projection,
  channel: Channel,
  signal: AbortSignal,
  compact: boolean,
) {
  const seen = new Set([rootId]);
  let omitted = 0;

  let level: Node[] = [{ id: rootId, path: "0", name: coordinatorLabel, snapshot: root }];
  // Walk only recorded edges, verify each backlink and bound fanout across all depths.
  while (level.length) {
    signal.throwIfAborted();
    const next: Node[] = [];
    for (let i = 0; i < level.length; i += 4) {
      const group = level.slice(i, i + 4);
      await Promise.all(group.map(async node => {
        if (node.snapshot) return;
        try {
          const cached = compact && leaves.get(leafKey(node, channel));
          if (cached && cached.expires > Date.now() && await unchangedTail(node.id, cached.revision, signal)) {
            node.cached = cached;
            return;
          }
          const snapshot = await dashboardHistory(node.id, signal, false);
          if (snapshot && session(snapshot.view).parent?.sessionId === node.parent?.id)
            node.snapshot = snapshot;
        } catch { signal.throwIfAborted(); }
      }));
      for (const node of group) {
        const { id, name, snapshot, parent, path, cached } = node;
        signal.throwIfAborted();
        if (cached) {
          yield { agent: cached.agent, path, revision: cached.revision };
          continue;
        }
        if (!snapshot) {
          yield { agent: { name, status: "unavailable", tools: [], assignments: [] }, path };
          continue;
        }
        const { view } = snapshot;
        const agent = compact ? summary(snapshot, name, channel) : {
          name, ...sessionStatus(view), metrics: metrics(snapshot),
          description: channel.roleDescription?.(name),
          assignments: parent && channel.assignment ? delegatedTurns(view, parent.view, id, parent.name,
            (message, result) => channel.assignment?.(name, message, result)) : [],
          tools: inspectTools(view, channel),
        };
        const descendants = children(view);
        const revision = position(view);
        if (compact && parent && !descendants.length && revision && agent.tools.length <= 2000) {
          const key = leafKey(node, channel);
          leaves.delete(key);
          leaves.set(key, { agent, revision, expires: Date.now() + 600000 });
          while (leaves.size > 64) leaves.delete(leaves.keys().next().value!);
        }
        yield { agent, path, revision };
        for (const [index, child] of descendants.entries()) {
          if (seen.has(child.sessionId)) continue;
          seen.add(child.sessionId);
          if (seen.size > 33) { omitted++; continue; }
          next.push({ path: path + "." + index, id: child.sessionId, name: localToolName(child.name, channel.mount), parent: { id, name, view } });
        }
      }
    }
    level = next;
  }
  yield { omitted };
}

export async function inspectActivity(
  rootId: string, root: Projection, channel: Channel, signal: AbortSignal,
): Promise<ActivityInspection> {
  const report: ActivityInspection = { agents: [] };
  for await (const row of walkActivity(rootId, root, channel, signal, false)) {
    if (row.agent) report.agents.push(row.agent);
    else report.omitted = row.omitted;
  }
  return report;
}

// Reuse the dashboard's private event stream proxy. The first frame needs only
// the admitted root. A final frame distinguishes completion from a dropped stream.
export function activityStream(rootId: string, root: Projection, channel: Channel, signal: AbortSignal) {
  const close = new AbortController();
  const rows = walkActivity(rootId, root, channel, AbortSignal.any([signal, close.signal]), true);
  const encoder = new TextEncoder();
  return new Response(new ReadableStream({
    async pull(controller) {
      const row = await rows.next();
      if (row.done) controller.close();
      else controller.enqueue(encoder.encode("data: " + JSON.stringify(row.value) + "\n\n"));
    },
    cancel() { close.abort(); return rows.return().then(() => {}); },
  }), { headers: {
    "content-type": "text/event-stream", "cache-control": "private, no-store, no-transform",
    "x-accel-buffering": "no",
  } });
}

// A path contains only child ordinals. Resolve it from the admitted root and
// verify every backlink, including on subsequent pages of long values.
export async function activityPart(rootId: string, root: Projection, channel: Channel, signal: AbortSignal, url: URL) {
  const part = url.searchParams.get("part") ?? "";
  if (!/^0(?:\.\d{1,5}){0,32}:(work|\d{1,5})$/.test(part)) return;
  const [path, target] = part.split(":");
  let id = rootId, name = coordinatorLabel, snapshot = root;
  let parent: Node["parent"];
  const seen = new Set([rootId]);
  for (const step of path.split(".").slice(1)) {
    const child = children(snapshot.view)[Number(step)];
    if (!child || seen.has(child.sessionId)) return;
    seen.add(child.sessionId);
    const next = await dashboardHistory(child.sessionId, signal, false);
    if (!next || session(next.view).parent?.sessionId !== id) return;
    parent = { id, name, view: snapshot.view };
    id = child.sessionId;
    name = localToolName(child.name, channel.mount);
    snapshot = next;
  }
  const { view } = snapshot;
  const work = target === "work";
  const agent: AgentInspection = {
    name, status: sessionStatus(view).status, description: channel.roleDescription?.(name),
    assignments: work && parent && channel.assignment ? delegatedTurns(view, parent.view, id, parent.name,
      (message, result) => channel.assignment?.(name, message, result)) : [],
    tools: work ? [] : inspectTools(view, channel, Number(target)),
  };
  if (!work && !agent.tools.length) return;
  return activityContent({ agents: [agent] }, url);
}
