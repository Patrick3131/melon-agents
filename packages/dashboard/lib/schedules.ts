import type { AgentStatus, Definition, ResultTable, ScheduleRun } from "@melon/agent-contract";
import type { ScheduleRecord } from "eve/schedules";

export function scheduleExample() {
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  return `Every Monday at 09:00 (${timezone}), summarize the open questions.`;
}

export const repeatOptions = new Map([
  ["*", "Daily"], ["1-5", "Weekdays"], ["1", "Mondays"], ["2", "Tuesdays"],
  ["3", "Wednesdays"], ["4", "Thursdays"], ["5", "Fridays"], ["6", "Saturdays"], ["0", "Sundays"],
]);

// Only recognize the presets the editor can round-trip. Eve owns cron validation.
export function simpleCron(cron: string) {
  const match = /^(\d{1,2}) (\d{1,2}) \* \* (\S+)$/.exec(cron);
  if (!match) return;
  const [, minute, hour, day] = match;
  const label = repeatOptions.get(day);
  if (!label || Number(hour) > 23 || Number(minute) > 59) return;
  return { day, label, time: hour.padStart(2, "0") + ":" + minute.padStart(2, "0") };
}

export function scheduleLabel(cron: string) {
  const preset = simpleCron(cron);
  return preset ? preset.label + " at " + preset.time : cron;
}

export type Task = ScheduleRecord & { next?: number | null; workspace?: boolean; managedBy?: string; destination?: string };
export type ScheduleRow = {
  key: string;
  agent: Pick<Definition, "id" | "name" | "dashboardChat" | "conversation">;
  title: string;
  expression: ScheduleRecord["expression"];
  state: "active" | "paused" | "blocked" | "completed";
  next?: number | null;
  destination?: string;
  task?: Task;
};

// Catalog cron definitions include infrastructure clocks. Only use published
// status entries and authorized Eve records to describe user-facing work.
export function scheduleRows(
  agent: ScheduleRow["agent"],
  tasks: Task[],
  checks: AgentStatus["schedules"] = [],
) {
  const rows: ScheduleRow[] = checks.map(({ name, timezone, next, state, destination, ...timing }) => ({
    key: JSON.stringify([agent.id, "check", name]),
    agent,
    title: name,
    expression: "cron" in timing ? { type: "cron", cron: timing.cron, timezone } : { type: "single", at: timing.at, timezone },
    state,
    destination,
    next,
  }));
  for (const task of tasks) {
    rows.push({
      key: JSON.stringify([agent.id, "task", task.workspace, task.scheduleId]),
      agent,
      title: task.displayName || task.name,
      expression: task.expression,
      state: task.state === "inactive" ? "paused" : task.state,
      next: task.state === "active" ? task.next : null,
      task,
      destination: task.destination,
    });
  }
  return rows;
}

// Older one-time reports only have Eve's completed record.
export function scheduleHistory(tasks: Task[], history: ScheduleRun[] = []): ScheduleRun[] {
  const known = new Set(history.map(run => run.scheduleId));
  return [...history, ...tasks.flatMap((task): ScheduleRun[] =>
    task.state !== "completed" || known.has(task.scheduleId) ? [] : [{
      id: task.scheduleId,
      scheduleId: task.scheduleId,
      workspace: task.workspace, managedBy: task.managedBy, destination: task.destination,
      name: task.displayName || task.name,
      timezone: task.expression.timezone ?? "UTC",
      ranAt: task.updatedAt,
      outcome: "unavailable",
    }],
  )];
}

// Status readers can publish recurring checks without an editable Eve schedule.
export function offersSchedules(agent: Definition) {
  return !!(agent.scheduling || agent.workspaceSchedules || agent.hasStatus);
}

export type ScheduleSource = { agent: string; kind: "checks" | "jobs" | "workspace"; cursor?: string };

// Each adapter has its own cursor. Queue any continuations behind the other
// agents so that a long task list does not monopolize the overview.
export function scheduleSources(agents: Definition[]) {
  const sources: ScheduleSource[] = [];
  for (const agent of agents) {
    if (agent.scheduling?.state === "ready") {
      if (agent.workspaceSchedules) sources.push({ agent: agent.id, kind: "workspace" });
      if (!agent.workspaceSchedules || agent.workspaceSchedules.ownerReminders)
        sources.push({ agent: agent.id, kind: "jobs" });
    }
    if (agent.hasStatus) sources.push({ agent: agent.id, kind: "checks" });
  }
  return sources;
}

export type SchedulePage = {
  source: ScheduleSource;
  data: Task[];
  history?: ScheduleRun[];
  checks?: AgentStatus["schedules"];
  cursor?: string | null;
  failed?: boolean;
};

export async function scheduleBatch(
  queue: ScheduleSource[],
  read: (source: ScheduleSource) => Promise<Omit<SchedulePage, "source">>,
) {
  const batch = await Promise.all(queue.slice(0, 4).map(async (source): Promise<SchedulePage> => {
    try { return { ...await read(source), source }; }
    catch { return { source, data: [], failed: true }; }
  }));
  const next = queue.slice(batch.length);
  for (const { source, cursor } of batch) {
    if (cursor && cursor !== source.cursor) next.push({ ...source, cursor });
  }
  return { batch, next: next.length ? next : undefined };
}

export function scheduleGroup(agent: Definition, pages: SchedulePage[]) {
  const sources = pages.filter(page => page.source.agent === agent.id);
  const rows: ScheduleRow[] = [];
  const history: ScheduleRun[] = [];
  for (const kind of ["checks", "jobs", "workspace"]) {
    const records = sources.filter(({ source }) => source.kind === kind);
    if (!records.length || records.some(record => record.failed)) continue;
    const info = kind === "workspace"
      ? { workspace: true, managedBy: agent.name, destination: agent.workspaceSchedules?.audience }
      : kind === "jobs" && agent.workspaceSchedules
        ? { managedBy: "Owner", destination: "Private reminder" } : {};
    const tasks = records.flatMap(page => page.data.map(task => ({ ...info, ...task })));
    const runs = records.flatMap(page => page.history ?? []).map(run => ({ ...info, ...run }));
    rows.push(...scheduleRows(agent, tasks, records.flatMap(page => page.checks ?? [])));
    history.push(...scheduleHistory(tasks, runs));
  }
  return { agent, rows, history, failed: sources.some(page => page.failed) };
}

// No output descriptor was supplied. Only an explicitly attributed turn can
// associate a record with this execution, even when a chat contains many jobs.
export function attributedOutputs(agent: string, run: ScheduleRun, tables: ResultTable[]) {
  if (!run.conversationId || !run.turnId) return [];
  return tables.flatMap(table => table.items?.filter(item => item.contributors.some(contributor =>
    contributor.agent === agent && contributor.conversationId === run.conversationId && contributor.turnId === run.turnId
  )) ?? []);
}
