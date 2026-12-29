import { failureOutput } from "./tool-previews";
import { agentCallActivity } from "eve/client";

import { inspectionText, referenceNotice, safeText } from "./inspection-content";
import type { Assignment } from "./inspection.ts";

import { calls, deliveries, parts, reply, type CallObservation, activeTurn, activity, failure, runs, session, turns, usage, type SessionView } from "eve/events";
import { inspectFailure, sessionMetrics } from "./inspection";

export const coordinatorLabel = "Coordinator";

// Both live and persisted Activity views honor Eve's withholding flags.
export function activityPayload(call: CallObservation) {
  const input = call.input === undefined ? call.inputRef?.preview : call.input;
  const output = call.output === undefined ? call.outputRef?.preview : call.output;
  return {
    input: call.inputRef?.withheld ? undefined : input,
    output: call.outputRef?.withheld ? undefined : call.state === "failed" && call.kind === "tool"
      ? failureOutput(call.error?.message, output) : output,
  };
}

export function sessionActivityMetrics(view: SessionView) {
  return sessionMetrics(usage(view).total, runs(view));
}

// Session failure can occur without a settled turn. Let Eve resolve both.
export function sessionStatus(view: SessionView) {
  const active = activeTurn(view);
  const last = active ?? turns(view).at(-1);
  const error = failure(view, last?.turnId);
  if (error) return { status: "failed", failure: inspectFailure(error) };
  const state = activity(view);
  if (state.kind !== "idle") return { status: state.kind.replaceAll("-", " ") };
  return { status: last?.outcome ?? session(view).outcome ?? "idle" };
}

export function visibleTool(call: { hidden?: boolean; name: string }) {
  return !call.hidden && call.name !== "eve__task_wait";
}

// Join by Eve's delivery IDs, including follow-ups to an existing child.
// Neither timestamps nor the wording of a prompt identify the sending call.
export function delegatedTurns(
  view: SessionView,
  parent: SessionView,
  childId: string,
  caller: string,
  project: (message: string, result: unknown) => Assignment | undefined,
): Assignment[] {
  const links = new Map<string, CallObservation>();
  for (const call of calls(parent)) {
    if (call.kind !== "agent") continue;
    const activity = agentCallActivity({ view: parent, agents: {}, messages: [] }, call.callId);
    if (activity.status !== "linked") continue;
    for (const child of activity.sessions) {
      if (child.sessionId !== childId) continue;
      for (const delivery of child.deliveries) links.set(delivery.deliveryId, call);
    }
  }
  return turns(view).flatMap(({ turnId, outcome, startedAt, endedAt }) => {
    const incoming = deliveries(view, { turnId }).filter(d => !d.reply);
    if (!incoming.length) return [];
    const originals: string[] = [];
    const messages: string[] = [];
    let linked = true;
    for (const d of incoming) {
      const owner = links.get(d.deliveryId);
      if (owner && (!visibleTool(owner) || owner.inputRef?.withheld)) return [];
      const text = d.parts?.flatMap(p => p.kind === "text" ? [p.text] : []).join("\n") ?? "";
      const input = owner?.input;
      const message = input && typeof input === "object" && "message" in input ? input.message : undefined;
      originals.push(text);
      messages.push(typeof message === "string" ? message : text);
      if (!owner) linked = false;
    }
    const question = messages.join("\n\n");
    const original = originals.join("\n\n");
    const settled = reply(view, turnId).filter(p => !p.interrupted && (p.kind === "result" || p.kind === "text"));
    if (!settled.length && outcome === "completed") {
      const final = parts(view, { turnId, kind: "result" }).findLast(p => p.phase === "reply" && !p.interrupted);
      if (final) settled.push(final);
    }
    const results = settled.filter(p => p.kind === "result");
    const values = results.length ? results : settled;
    const ref = values.find(p => p.valueRef?.withheld)?.valueRef ?? values.find(p => p.valueRef)?.valueRef;
    const output = values.length === 1 ? values[0].value :
      values.map(p => inspectionText(p.value)).filter(Boolean).join("\n\n") || undefined;
    const task = project(question, ref?.withheld ? undefined : output);
    if (!task) return [];
    const details = original && original !== question ? project(original, undefined)?.question : undefined;
    return [{
      ...task,
      question: task.question && safeText(task.question),
      answer: task.answer && safeText(task.answer),
      original: details && safeText(details),
      caller: linked ? caller : undefined,
      start: startedAt,
      end: endedAt,
      notice: referenceNotice(ref) ?? (!outcome ? "Waiting for a response…" : undefined),
    }];
  });
}
