import { experimental_streamedQuery, queryOptions, useQuery } from "@tanstack/react-query";
import { api } from "../../lib/api";
import { useSyncExternalStore } from "react";
import type { ActivityInspection, AgentInspection } from "@melon/agent-contract";

export type ActivityRow = { agent: AgentInspection; path: string; revision?: number; agentId?: string; specialists?: number };
type Frame = ActivityRow | { omitted: number };
export type ActivityReport = ActivityInspection & { rows: ActivityRow[] };

// The private proxy forwards one JSON event per agent. Require the final count
// before treating the report as complete, even on a clean HTTP disconnect.
export async function* activityFrames(response: Response): AsyncGenerator<Frame> {
  if (!response.ok || !response.body)
    throw Object.assign(Error("Activity unavailable"), { status: response.status });
  let pending = "";
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) throw new TypeError("Activity stream interrupted");
      pending += value;
      let end: number;
      while ((end = pending.indexOf("\n\n")) >= 0) {
        const line = pending.slice(0, end);
        pending = pending.slice(end + 2);
        if (!line.startsWith("data: ")) continue;
        const frame: Frame = JSON.parse(line.slice(6));
        yield frame;
        if ("omitted" in frame) return;
      }
    }
  } finally { await reader.cancel().catch(() => {}); }
}

export function activityQuery(id: string) {
  return queryOptions({
    queryKey: ["activity", id],
    staleTime: 5000,
    retry: (count, error) => count < 1 && (error instanceof TypeError || Number((error as { status?: number }).status) >= 500),
    queryFn: experimental_streamedQuery<Frame, ActivityReport>({
      refetchMode: "replace",
      initialValue: { agents: [], rows: [] },
      reducer: (report, frame) => "agent" in frame
        ? frame.path === "0" ? { agents: [frame.agent], rows: [frame] }
          : { agents: [...report.agents, frame.agent], rows: [...report.rows, frame] }
        : { ...report, omitted: frame.omitted },
      async *streamFn({ signal }) {
        // Some production proxies buffer finite streams. Paint the lead before
        // asking for any specialist history, even on a completely cold server.
        const path = "conversations/" + encodeURIComponent(id) + "?activity=1&summary=";
        const lead = await api<ActivityRow & { specialists: number }>(path + "lead", { signal });
        yield lead;
        if (!lead.specialists) {
          yield { omitted: 0 };
          return;
        }
        const response = await fetch("/api/" + path + "1",
          { signal, cache: "no-store" });
        // The stream repeats the lead. Keep its ownership and direct-child count.
        for await (const frame of activityFrames(response)) {
          yield "agent" in frame && frame.path === "0"
            ? { ...frame, agentId: lead.agentId, specialists: lead.specialists } : frame;
        }
      },
    }),
  });
}

function subscribe(notify: () => void) {
  window.addEventListener("hashchange", notify);
  return () => window.removeEventListener("hashchange", notify);
}

export function useActivityLink(id?: string) {
  const active = useSyncExternalStore(subscribe, () => location.hash === "#activity", () => null);
  const query = useQuery({ ...activityQuery(id ?? ""), enabled: !!id && !!active });
  // Run-based conversations have a separate execution history in the chat view.
  const lead = query.data?.rows[0];
  const fallback = (query.error as { status?: number } | null)?.status === 404 || (lead && !lead.agentId);
  return { query, pending: !!id && active === null, direct: !!id && !!active && !fallback };
}
