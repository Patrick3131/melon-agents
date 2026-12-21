import { delivery, openInteractions, session, turn, type SessionView } from "eve/events";
import type { ScheduleRun } from "@melon/agent-contract";

// A conversation can outlive any number of scheduled and human turns.
export function scheduledOutcome(view: SessionView, id: string): Partial<ScheduleRun> {
  const d = delivery(view, id);
  if (!d) return { outcome: "unavailable" };
  const t = d.turnId ? turn(view, d.turnId) : undefined;
  const startedAt = t?.startedAt ? Date.parse(t.startedAt) : undefined;
  const durationMs = startedAt !== undefined && t?.endedAt
    ? Math.max(0, Date.parse(t.endedAt) - startedAt) : undefined;
  const outcome = d.outcome === "refused" || d.outcome === "ignored" || d.outcome === "failed"
    ? d.outcome : d.outcome === "awaiting-input" ? "waiting" : t?.outcome ??
      (session(view).status === "ended" ? "unavailable" :
        t ? (openInteractions(view).length ? "waiting" : "running") :
          d.status === "admitted" ? "dispatched" : "unavailable");
  return { turnId: t?.turnId, outcome, startedAt, durationMs };
}
