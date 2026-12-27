import { activityPayload, coordinatorLabel, delegatedTurns, sessionActivityMetrics, sessionStatus, visibleTool } from "@melon/agent-contract/eve-events";
import { localToolName, toolLabel } from "@melon/agent-runtime/inspection";
import { sessions } from "eve/server";
import { conversationOf, type SessionStreamEvent } from "eve/client";
import {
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

function inspectTools(view: SessionView, channel: Channel): ToolInspection[] {
  const visible = calls(view).filter(visibleTool);
  const tools = visible.map((c) => {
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
  return tools;
}

export async function inspectActivity(
  rootId: string,
  root: Snapshot,
  channel: Channel,
  signal: AbortSignal,
): Promise<ActivityInspection> {
  const agents: AgentInspection[] = [];
  const seen = new Set([rootId]);
  let omitted = 0;
  type Node = { id: string; name: string; snapshot?: Snapshot; parent?: { id: string; name: string; view: SessionView } };
  let level: Node[] = [{ id: rootId, name: coordinatorLabel, snapshot: root }];
  // Walk only recorded edges, verify each backlink and bound fanout across all depths.
  while (level.length) {
    const next: Node[] = [];
    for (let i = 0; i < level.length; i += 4) {
      const group = level.slice(i, i + 4);
      await Promise.all(group.map(async node => {
        if (node.snapshot) return;
        try {
          const snapshot = await readSession(node.id, signal);
          if (snapshot && session(snapshot.view).parent?.sessionId === node.parent?.id)
            node.snapshot = snapshot;
        } catch { signal.throwIfAborted(); }
      }));
      for (const { id, name, snapshot, parent } of group) {
        if (!snapshot) {
          agents.push({ name, status: "unavailable", tools: [], assignments: [] });
          continue;
        }
        const { view } = snapshot;
        agents.push({
          name, ...sessionStatus(view), metrics: metrics(snapshot),
          description: channel.roleDescription?.(name),
          assignments: parent && channel.assignment ? delegatedTurns(view, parent.view, id, parent.name,
            (message, result) => channel.assignment?.(name, message, result)) : [],
          tools: inspectTools(view, channel),
        });
        for (const child of children(view)) {
          if (seen.has(child.sessionId)) continue;
          seen.add(child.sessionId);
          if (seen.size > 33) { omitted++; continue; }
          next.push({ id: child.sessionId, name: localToolName(child.name, channel.mount), parent: { id, name, view } });
        }
      }
    }
    level = next;
  }
  return { agents, omitted };
}
