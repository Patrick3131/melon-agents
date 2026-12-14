import { activeTurn, activity, failure, runs, session, turns, usage, type SessionView } from "eve/events";
import { inspectFailure, sessionMetrics } from "./inspection";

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
