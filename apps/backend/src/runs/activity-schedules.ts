import type { Installation } from "@melon/agent-runtime/host";
import type { ScheduleRun } from "@melon/agent-contract";
import { sql } from "../store";
import { inScope, type ActivityQuery, type Occurrence } from "./activity";

// Each registered adapter returns all retained receipts on its first page.
// Scope each read through Eve just like Schedules. Never enumerate provider
// storage or open the conversations behind a schedule to build the list.
export async function scheduleSummaries(
  query: ActivityQuery, entries: readonly Installation[], signal: AbortSignal,
  list: (tool: string) => Promise<ScheduleRun[]>,
) {
  const sources: { agent: string; read: () => Promise<ScheduleRun[]> }[] = [];
  if (query.type !== "chats") for (const entry of entries) {
    if (!inScope(query, entry.agent.definition)) continue;
    const agent = entry.agent.definition.id;
    const { workspaceSchedules, scheduleTool, status, scheduling } = entry;
    if (workspaceSchedules) sources.push({ agent, read: () => list(workspaceSchedules.adapter) });
    if (scheduleTool && (scheduling?.state === "ready" || !workspaceSchedules && !scheduling)) {
      sources.push({ agent, read: () => list(scheduleTool) });
    }
    if (status && (scheduling || scheduleTool || workspaceSchedules)) {
      sources.push({ agent, read: async () => (await status(sql)).scheduleHistory ?? [] });
    }
  }
  const occurrences = new Map<string, Occurrence>();
  let unavailable = false;
  for (let i = 0; i < sources.length; i += 4) {
    signal.throwIfAborted();
    const batch = sources.slice(i, i + 4);
    const results = await Promise.allSettled(batch.map(async source => source.read()));
    for (const [j, result] of results.entries()) {
      if (result.status === "rejected") {
        unavailable = true;
        continue;
      }
      const { agent } = batch[j];
      for (const { id, name, ranAt, outcome } of result.value) {
        occurrences.set(JSON.stringify([agent, id]), {
          id, agent, ranAt, outcome, name: name.replace(/--[a-f0-9-]{36}$/i, ""),
        });
      }
    }
  }
  return { rows: [...occurrences.values()], unavailable };
}
