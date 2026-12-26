import type { AgentStatus, Definition, ScheduleRun } from "@melon/agent-contract";
import type { ScheduleRecord } from "eve/schedules";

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
  agent: Pick<Definition, "id" | "name">;
  title: string;
  expression: ScheduleRecord["expression"];
  state: "active" | "paused" | "blocked" | "completed";
  next?: number | null;
  task?: Task;
};

// Catalog cron definitions include infrastructure clocks. Only use published
// status entries and authorized Eve records to describe user-facing work.
export function scheduleRows(
  agent: ScheduleRow["agent"],
  tasks: Task[],
  checks: AgentStatus["schedules"] = [],
) {
  const rows: ScheduleRow[] = checks.map(({ name, timezone, next, state, ...timing }) => ({
    key: JSON.stringify([agent.id, "check", name]),
    agent,
    title: name,
    expression: "cron" in timing ? { type: "cron", cron: timing.cron, timezone } : { type: "single", at: timing.at, timezone },
    state,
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
