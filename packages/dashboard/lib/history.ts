import type { Run } from "@melon/agent-contract";

// Archived runs can contain structured inputs without a free-text field.
export function turnText(input: Run["input"], field: string): string {
  if (typeof input === "string") return input;
  if (!input || typeof input !== "object") return "";
  if (!Array.isArray(input) && typeof input[field] === "string") return input[field];
  return Object.entries(input)
    .filter(([, value]) => value != null && value !== "")
    .map(([key, value]) => key + " · " + (typeof value === "string" ? value : JSON.stringify(value)))
    .join("\n");
}

export type RunSummary = Pick<
  Run,
  | "id"
  | "agentId"
  | "agentName"
  | "status"
  | "createdAt"
  | "subject"
  | "conversationId"
  | "turnId"
> & { scheduled?: boolean; source?: string; label?: string };

// Preserve newest-first ordering. Standalone jobs always get their own row.
export function groupRuns(rows: RunSummary[], flat = false) {
  const groups = new Map<string, RunSummary[]>();
  for (const row of rows) {
    const key =
      !flat && row.conversationId
        ? JSON.stringify([row.agentId, row.conversationId])
        : row.id;
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  return [...groups.values()];
}

export function stamp(s: string) {
  return new Date(s).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}
