export type ResultCell = string | number | boolean | null | { label: string; href: string };
export interface ResultColumn {
  id: string;
  label: string;
  type: "text" | "number" | "boolean" | "date" | "datetime" | "link";
  help?: string;
}
export interface ResultTable {
  id: string;
  name: string;
  columns: ResultColumn[];
  defaultSort?: { column: string; direction: "asc" | "desc" };
  rows: ResultCell[][];
}

export function validateResults(tables: ResultTable[]) {
  const ids = new Set<string>();
  for (const table of tables) {
    const columns = new Set(table.columns.map(c => c.id));
    if (!table.id || ids.has(table.id) || !columns.size || columns.has("") ||
        columns.size !== table.columns.length ||
        (table.defaultSort && !columns.has(table.defaultSort.column)) ||
        table.rows.some(row => row.length !== columns.size))
      throw new Error("Invalid result table");
    ids.add(table.id);
  }
  return tables;
}

// Only include display-safe diagnostics. Keep raw errors and payloads private.
export interface ScheduleIssue {
  message: string;
  source?: { label: string; href: string };
}

export interface ScheduleRun {
  conversationId?: string;
  scheduleId?: string;
  id: string;
  name: string;
  ranAt: number;
  scheduledAt?: number;
  timezone: string;
  issues?: ScheduleIssue[];
  turnId?: string;
  startedAt?: number;
  durationMs?: number;
  externalUrl?: string;
  outcome: "completed" | "dispatched" | "running" | "waiting" | "failed" | "cancelled" | "refused" | "ignored" | "unavailable";
}

export interface AgentStatus {
  scheduleHistory?: ScheduleRun[];
  tone?: "positive" | "warning" | "error";
  schedules?: Array<{
    name: string;
    state: "active" | "paused" | "blocked";
    destination?: string;
    timezone: string;
    next: number | null;
    last?: number;
  } & ({ cron: string } | { at: string })>;
  title: string;
  state: string;
  detail?: string;
  items: { label: string; href: string; description?: string }[];
}
