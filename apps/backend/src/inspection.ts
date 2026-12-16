import { sessionActivityMetrics, sessionStatus, visibleTool } from "@melon/agent-contract/eve-events";
import { toolLabel, toolPreview } from "@melon/agent-runtime/inspection";
import { filePath, shellPreview, workflowPreview } from "./tool-previews";
import { sessions } from "eve/server";
import { conversationOf, type SessionStreamEvent } from "eve/client";
import {
  calls,
  children,
  deliveries,
  parts,
  reply,
  session,
  turns,
  type SessionView,
} from "eve/events";
import {
  inspectFailure,
  redact,
  type AgentInspection,
  type ActivityInspection,
  type SessionMetrics,
  type ToolInspection,
} from "@melon/agent-contract";
import type { Installation } from "@melon/agent-runtime/host";
import { configuredWindow } from "@melon/agent-runtime";

type Channel = NonNullable<Installation["conversations"]> & { mount?: string };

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
  const text = String(redact(value))
    .replace(/\b(?:Bearer\s+|xox[baprs]-|sk-)[\w.-]+/gi, "[redacted]")
    .replace(
      /((?:api[_-]?key|password|authorization|cookie|secret|token)["']?\s*[:=]\s*)[^\n]+/gi,
      "$1[redacted]",
    )
    .replace(/\b(?:wrun_|wstep_)[\w-]+/g, "[internal]");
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
  const data = (output ?? {}) as Record<string, unknown>;
  if (kind === "agent") {
    // Use the same assignment policy as the specialist panel. Never dump a
    // raw task envelope, which can include routing and session identifiers.
    if (typeof args.message !== "string") return;
    const task = channel.assignment?.(name, args.message, output);
    return { request: task?.question, result: task?.answer };
  }
  if (name === "bash") return shellPreview(args, data);
  if (["read_file", "write_file", "edit_file", "grep", "glob"].includes(name)) {
    const safePath = filePath(
      String(args.filePath ?? args.path ?? data.path ?? ""),
    );
    const outcome =
      name === "write_file" && data.path
        ? data.existed
          ? "File updated"
          : "File created"
        : typeof data.replacements === "number"
          ? data.replacements + " replacements"
          : typeof data.totalLines === "number"
            ? data.totalLines + " lines"
            : typeof data.count === "number"
              ? data.count + " matches"
              : undefined;
    return { summary: safePath, request: safePath ?? "File details hidden", result: outcome };
  }
  if (name === "workflow") {
    const details = workflowPreview(args, data);
    return { ...details, request: details.request ?? "Script hidden" };
  }
  return channel.tool?.(name, input, output) ?? toolPreview(name, input, output);
}

function inspectTools(view: SessionView, channel: Channel): ToolInspection[] {
  const visible = calls(view).filter(visibleTool);
  const tools = visible.map((c) => {
    const name = c.name.split("__").at(-1)!;
    const details = toolDetails(name, c.input, c.output, channel, c.kind);
    return {
      name,
      delegation: c.kind === "agent" || undefined,
      label: toolLabel(c.name, channel.mount, channel.toolLabels),
      status: c.state,
      failure: c.state === "failed" ? inspectFailure(c.error) : undefined,
      start: c.startedAt,
      end: c.endedAt,
      summary: preview(details?.summary, 120),
      request: preview(details?.request ?? (c.inputRef ? "Input stored separately" : undefined), 1400),
      result: preview(
        details?.result ??
          (c.outputRef ? "Result stored separately" : undefined),
      ),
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
    workflow.result = preview(
      [workflow.result, ...rows].filter(Boolean).join("\n"),
    );
  }
  return tools;
}

function describe(
  name: string,
  snapshot: Snapshot,
  channel: Channel,
  root = false,
): AgentInspection {
  const { view } = snapshot;
  // Coordinator turns belong to Chat. Only delegated work has assignments.
  const assignments = root ? [] : turns(view).flatMap(({ turnId, outcome }) => {
    const prompt = deliveries(view, { turnId })
      .flatMap(d => (d.parts ?? []).flatMap(p =>
        p.kind === "text" ? [p.text] : [],
      ))
      .filter(Boolean)
      .join("\n");
    if (!prompt) return [];
    const answer = reply(view, turnId);
    // Some replayed turns have two settlements and no resolved reply.
    // Never substitute a partial generation or another turn's output.
    const result =
      answer.find((p) => p.kind === "result") ??
      answer.find((p) => p.kind === "text") ??
      (outcome === "completed" && !answer.length
        ? parts(view, { turnId, kind: "result" }).findLast(
            (p) =>
              p.phase === "reply" && !p.interrupted && p.value !== undefined,
          )
        : undefined);
    const detail = channel.assignment?.(name, prompt, result?.value);
    return detail
      ? [
          {
            title: preview(detail.title, 120),
            question: preview(detail.question),
            answer: preview(detail.answer, 4000),
          },
        ]
      : [];
  });
  return {
    name,
    ...sessionStatus(view),
    metrics: metrics(snapshot),
    assignments,
    tools: inspectTools(view, channel),
  };
}

export async function inspectActivity(
  rootId: string,
  root: Snapshot,
  channel: Channel,
  signal: AbortSignal,
): Promise<ActivityInspection> {
  const agents = [describe("Coordinator", root, channel, true)];
  // Only follow recorded edges. No caller-supplied child session selector.
  const linked = [
    ...new Map(children(root.view).map((c) => [c.sessionId, c])).values(),
  ];
  const selected = linked.slice(0, 32);
  for (let i = 0; i < selected.length; i += 4) {
    agents.push(
      ...(await Promise.all(
        selected.slice(i, i + 4).map(async (child) => {
          const name = child.name.split("__").at(-1)!;
          try {
            const snapshot = await readSession(child.sessionId, signal);
            if (snapshot && session(snapshot.view).parent?.sessionId === rootId)
              return describe(name, snapshot, channel);
          } catch {
            // Keep the remaining assignments inspectable if a child has expired.
          }
          return { name, status: "unavailable", tools: [], assignments: [] };
        }),
      )),
    );
  }
  return { agents, omitted: linked.length - selected.length };
}
