import { Client, ClientError, type SessionStreamEvent } from "eve/client";
import {
  call,
  calls,
  deliveries,
  emptySessionView,
  failure,
  foldEvents,
  position,
  reply,
  runs,
  session,
  turns,
  type SessionView,
} from "eve/events";
import { requestAfterCall } from "./lib/request-usage";
import { callContext } from "./lib/call-context";
import {
  redact,
  type Json,
  type Activity,
  type Run,
} from "@melon/agent-contract";

export interface SessionRef {
  id: string;
  revision: string;
}
type Entry = { revision: string; view: SessionView };
export function projectTurns(
  id: string,
  view: SessionView,
  rootName: string,
): Run[] {
  const identity = session(view);
  const agentId = identity.parent
    ? (identity.runtime?.agentId ?? "agent")
    : "coordinator";
  const subject = deliveries(view)
    .flatMap((d) => d.parts ?? [])
    .find((p) => p.kind === "text")
    ?.text.slice(0, 100);
  return turns(view).map((turn) => {
    const status = turn.outcome ?? "running";
    const messages = deliveries(view, { turnId: turn.turnId })
      .flatMap((d) => d.parts ?? [])
      .map((p) => (p.kind === "text" ? p.text : (p.filename ?? "Attachment")));
    const answer = reply(view, turn.turnId);
    const text = answer
      .filter((p) => p.kind === "text")
      .map((p) => p.value)
      .filter((v) => typeof v === "string")
      .join("\n");
    // A tool opts into a result view explicitly. Never parse assistant prose as JSON.
    const artifact = calls(view, { turnId: turn.turnId }).findLast(
      (c) =>
        !c.hidden &&
        c.endedAt &&
        c.output &&
        typeof c.output === "object" &&
        "dashboardResult" in c.output,
    )?.output;
    const structured = answer.findLast(
      (p) => p.kind === "result",
    );
    const result = structured
      ? redact(structured.value as Json)
      : artifact &&
          typeof artifact === "object" &&
          "dashboardResult" in artifact
        ? { message: text, data: redact(artifact.dashboardResult as Json) }
        : text;
    return {
      id: id + "--" + turn.turnId,
      workflowId: id,
      turnId: turn.turnId,
      ...(!identity.parent && {
        conversationId: id,
        subject: subject || rootName,
      }),
      agentId,
      agentName: identity.parent
        ? identity.runtime?.agentName || agentId
        : rootName,
      status,
      createdAt: turn.startedAt!,
      updatedAt: turn.endedAt ?? turn.startedAt!,
      done: turn.status === "settled" ? 1 : 0,
      total: 1,
      version: identity.runtime?.eveVersion ?? "",
      input: { message: messages.join("\n") },
      ...(result !== undefined && result !== "" && { result }),
      ...(status === "failed" && { error: failure(view, turn.turnId)?.message }),
    };
  });
}
function activity(view: SessionView, turnId: string): Activity[] {
  const result: Activity[] = [];
  const models = runs(view, { turnId });
  for (const run of models) {
    if (run.startedAt)
      result.push({
        id: run.runId,
        time: run.startedAt,
        title: "Model request",
        data: { model: run.modelId ?? "", status: "started" },
      });
    if (run.endedAt)
      result.push({
        id: run.runId + "-end",
        time: run.endedAt,
        title: "Model " + (run.outcome || "settled"),
        data: {
          kind: "model-usage",
          model: run.modelId ?? "",
          ...run.usage,
          tokens: run.usage
            ? run.usage.inputTokens + run.usage.outputTokens
            : null,
        },
      });
  }
  for (const call of calls(view, { turnId })) {
    if (call.hidden) continue;
    const data = { tool: call.name, callId: call.callId };
    if (call.startedAt)
      result.push({
        id: call.callId,
        time: call.startedAt,
        title: call.label || call.name,
        data: { ...data, kind: "tool-start" },
      });
    if (call.endedAt) {
      const next = requestAfterCall(models, call);
      result.push({
        id: call.callId + "-end",
        time: call.endedAt,
        title: call.name + " · " + call.state,
        data: {
          ...data,
          kind: "tool-end",
          status: call.state,
          nextRequest: next?.runId ?? null,
        },
      });
    }
  }
  return result.sort((a, b) => a.time.localeCompare(b.time));
}

// Make one reader per authenticated operator scope. Discovery belongs to the host.
export function createEveRuns(
  client: Client,
  discover: () => Promise<SessionRef[]> | SessionRef[],
  rootName: string,
) {
  const cache = new Map<string, Entry>();
  const pending = new Map<string, Promise<SessionView>>();
  async function load(ref: SessionRef) {
    const old = cache.get(ref.id);
    if (old?.revision === ref.revision) return old.view;
    const existing = pending.get(ref.id);
    if (existing) return existing;
    const work = (async () => {
      let view = old?.view ?? emptySessionView();
      const events: SessionStreamEvent[] = [];
      try {
        for await (const event of client.sessions.attach(ref.id).stream({
          startIndex: position(view),
          follow: false,
          reconnect: false,
          signal: AbortSignal.timeout(30000),
        }))
          events.push(event);
        view = foldEvents(view, events);
      } catch (error) {
        if (!(error instanceof ClientError && error.status === 410))
          throw error;
        // Retain already verified history when an older stream expires.
        view = old?.view ?? emptySessionView();
      }
      cache.set(ref.id, { revision: ref.revision, view });
      return view;
    })();
    pending.set(ref.id, work);
    try {
      return await work;
    } finally {
      pending.delete(ref.id);
    }
  }
  return {
    async list() {
      const refs = await discover();
      const present = new Set(refs.map((r) => r.id));
      for (const id of cache.keys()) if (!present.has(id)) cache.delete(id);
      const all: Run[] = [];
      for (let i = 0; i < refs.length; i += 8) {
        const groups = await Promise.all(
          refs
            .slice(i, i + 8)
            .map(async (r) => projectTurns(r.id, await load(r), rootName)),
        );
        all.push(...groups.flat());
      }
      return all
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map(
          ({
            id,
            agentId,
            agentName,
            createdAt,
            status,
            conversationId,
            subject,
            turnId,
          }) => ({
            ...(conversationId && { conversationId, subject, turnId }),
            id,
            agentId,
            agentName,
            createdAt,
            status,
          }),
        );
    },
    async detail(id: string, action?: string, callId?: string) {
      const [sessionId, turnId] = id.split("--");
      const ref = (await discover()).find((r) => r.id === sessionId);
      if (!ref) return null;
      const view = await load(ref);
      const run = projectTurns(sessionId, view, rootName).find(
        (r) => r.id === id,
      );
      if (!run) return null;
      if (action === "context") {
        const target = callId && call(view, callId);
        return target &&
          target.turnId === turnId &&
          target.endedAt &&
          !target.hidden
          ? callContext(view, target)
          : null;
      }
      if (action === "activity") return activity(view, turnId);
      if (action === "cancel" && run.status === "running")
        await client.sessions.attach(sessionId).cancel({ turnId });
      return run;
    },
  };
}
