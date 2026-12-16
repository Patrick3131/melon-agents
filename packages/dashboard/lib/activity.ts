import { itemFailed, type Activity, type AgentInspection, type Json } from "@melon/agent-contract";

export function data(event?: Activity): Record<string, Json> {
  const value = event?.data;
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

export function duration(ms: number) {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (ms > 0 && ms < 1000) return ms + " ms";
  if (seconds < 60) return seconds + "s";
  const minutes = Math.floor(seconds / 60);
  return (minutes >= 60 ? Math.floor(minutes / 60) + "h " : "") +
    minutes % 60 + "m " + String(seconds % 60).padStart(2, "0") + "s";
}

export function humanize(tool: string) {
  return tool.replaceAll("_", " ").replace(/^./, c => c.toUpperCase());
}

export interface Entry {
  id: string;
  events: Activity[];
  title: string;
  tool: string;
  status: string;
  time: string;
}

function historyEvent(event: Activity) {
  return event.id === "error" || ["resume", "recovery", "run-error"].includes(String(data(event).kind));
}

export function groupActivity(items: Activity[], live: boolean) {
  const resumedAt = items.findLast(e => data(e).kind === "resume" || data(e).kind === "recovery")?.time;
  const { phases, setupLabels } = data(items.find(e => e.id === "run"));
  const setup = new Set(Array.isArray(setupLabels) ? setupLabels : []);
  const groups = new Map<string, Activity[]>();
  for (const event of items) {
    const key = historyEvent(event) || data(event).kind === "finish" || event.parent === "run" || event.id.startsWith("discovery-") && !event.parent
      ? event.id : event.parent ?? "run";
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(event);
  }
  return Array.from(groups, ([id, events]) => {
    const start = events.find(e => e.id === id + "/start");
    const end = events.find(e => e.id === id);
    const input = data(events.find(e => data(e).observationId)).input;
    const url = input && typeof input === "object" && "url" in input && input.url;
    const label = String(data(start).taskTitle || data(start).url || url || data(start).label || data(start).domain || end?.title || (id === "run" ? "Run" : "Item " + id));
    const calls = new Map<Json, string>();
    const entries = new Map<string, Entry>();
    for (const e of events) {
      const d = data(e);
      if (d.kind === "tool-end" && d.observationId) calls.set(d.observationId, JSON.stringify([d.attempt, d.callId]));
    }
    for (const e of events) {
      const d = data(e);
      const model = d.attempt && d.step && String(d.kind).startsWith("model-");
      const key = d.callId ? JSON.stringify([d.attempt, d.callId]) : calls.get(d.observationId) ??
        (model ? JSON.stringify([d.attempt, "step", d.step]) : e.id);
      const entry: Entry = entries.get(key) ?? { id: id + "/" + key, events: [], title: e.title, tool: "", status: "", time: e.time };
      const pending = d.kind === "model-start" || d.kind === "tool-start";
      // Provider events can share a millisecond and arrive sorted by ID.
      if (pending && entry.events.length) { entry.events.unshift(e); continue; }
      if (!d.kind && d.observationId && data(entry.events.at(-1)).kind === "tool-end") {
        entry.events.splice(-1, 0, e);
        continue;
      }
      entry.events.push(e);
      entry.time = e.time;
      if (d.tool || d.observationId) entry.tool = String(d.tool || e.title);
      const failed = d.kind === "model-error" || itemFailed(d.status, e.title) || (d.status == null && d.error);
      entry.status = failed ? "failed" :
        pending ? (end || !live || (resumedAt && e.time < resumedAt) ? "interrupted" : "running") : "completed";
      entry.title = entry.tool ? humanize(entry.tool) : model ? "Model step " + d.step +
        (Array.isArray(d.tools) && d.kind === "model-usage" ? " · " + [...new Set(d.tools)].map(t => humanize(String(t))).join(", ") : "") :
        e === end && e.parent === "run" ? failed ? "Task failed" : "Task complete" : e.title;
      entries.set(key, entry);
    }
    const recordedPhase = data(end).phase ?? data(start).phase;
    const phaseKey = end && historyEvent(end) ? "history"
      : data(end).kind === "finish" || id === "finish" ? "finish"
      : recordedPhase === "prepare" || recordedPhase === "run" ? recordedPhase
      : id === "run" || id.startsWith("discovery-") || setup.has(data(start).label) ? "prepare" : "run";
    const phase = phaseKey === "history" ? "Run history" : phases && typeof phases === "object" && !Array.isArray(phases) ? String(phases[phaseKey] ?? "") : "";
    const rows = [...entries.values()].sort((a,b) => a.events[0].time.localeCompare(b.events[0].time) ||
      Number(a.events[0] === end) - Number(b.events[0] === end) || Number(b.events[0] === start) - Number(a.events[0] === start));
    const usage = totals(events);
    // A tool observation alone says nothing about who decided the outcome.
    const decision = rows.findLast(r => r.events.some(e => data(e).kind === "decision"));
    let ruleResult = decision?.events.some(e => data(e).initiator === "automatic") ? decision : undefined;
    // Older runs recorded the reason separately. Only use an unambiguous
    // reason from this item, never a later observation or another tool's output.
    if (ruleResult && !ruleResult.events.some(e => typeof data(e).evidence === "string")) {
      const time = ruleResult.time;
      const reasons = rows.filter(r => !r.tool && r.time <= time && r.events.some(e =>
        !data(e).kind && typeof data(e).evidence === "string"));
      if (reasons.length === 1) ruleResult = reasons[0];
    }
    return { id, label, rows, phase, phaseKey, ruleResult, usage, description: String(data(start).description || ""),
      elapsed: start && end ? duration(Date.parse(end.time) - Date.parse(start.time)) : undefined,
      time: events.at(-1)!.time };
  }).sort((a,b) => b.time.localeCompare(a.time));
}

// Nest only when the matching request is visible. Tool filters can hide its parent.
export function stepRows(rows: Entry[]) {
  const parents = new Map<string, Entry[]>();
  const stepKey = (row: Entry) => {
    const d = data(row.events.find(e => data(e).attempt && data(e).step));
    return d.attempt && d.step ? JSON.stringify([d.attempt, d.step]) : "";
  };
  for (const row of rows) {
    const key = stepKey(row);
    if (key && !row.tool) parents.set(key, []);
  }
  return rows.flatMap(row => {
    const children = parents.get(stepKey(row));
    if (row.tool && children) {
      children.push(row);
      return [];
    }
    return [{ row, children: children ?? [] }];
  });
}

export function totals(items: Activity[]) {
  const usage = items.filter(e => data(e).kind === "model-usage" || (!data(e).kind && e.title === "Model tool choices")).map(data);
  const sum = (field: string) => usage.length && usage.every(d => typeof d[field] === "number")
    ? usage.reduce((n, d) => n + Number(d[field]), 0) : undefined;
  const pages = items.filter(e => typeof data(e).reused === "boolean" && !(data(e).kind === "tool-end" && data(e).observationId));
  return { steps: usage.length, tokens: sum("tokens"), inputTokens: sum("inputTokens"), outputTokens: sum("outputTokens"),
    cacheReadTokens: sum("cacheReadTokens"), cacheWriteTokens: sum("cacheWriteTokens"),
    pages: pages.length, hits: pages.filter(e => data(e).reused).length };
}

// Group repeated assignments by role. A session total can include its children.
export function usageByRole(agents: AgentInspection[]) {
  const roles = new Map<string, { role: string; tokens: number; sessions: number }>();
  let recorded = 0;
  for (const [index, agent] of agents.entries()) {
    const tokens = agent.metrics?.ownTokens;
    if (tokens === undefined) continue;
    const key = index === 0 ? "" : agent.name;
    const row = roles.get(key) ?? { role: agent.name, tokens: 0, sessions: 0 };
    row.tokens += tokens;
    row.sessions++;
    roles.set(key, row);
    recorded += tokens;
  }
  return { rows: [...roles.values()], recorded };
}
