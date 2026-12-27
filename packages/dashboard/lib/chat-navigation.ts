import type { ActivitySummary, ResultItem } from "@melon/agent-contract";
import { scopedPath, teamLink } from "./teams";

function activityTeam(groups: string[] = [], selected?: string) {
  return selected && groups.includes(selected) ? selected : groups[0] ?? "";
}

export function activityChatHref(
  row: Pick<ActivitySummary, "conversationId" | "turnId">, groups: string[] = [], selected?: string,
) {
  if (!row.conversationId) return;
  const team = activityTeam(groups, selected);
  const href = teamLink(team, "chats", { chat: row.conversationId });
  return href + (row.turnId ? "#turn-" + encodeURIComponent(row.turnId) : "");
}

export function activityRunHref(row: Pick<ActivitySummary, "kind" | "agentId" | "id">, groups?: string[], selected?: string) {
  const team = activityTeam(groups, selected);
  return row.kind === "schedule" ? scopedPath("/schedules", team, { agent: row.agentId, occurrence: row.id })
    : scopedPath("/runs/" + encodeURIComponent(row.id), team);
}

// On a team, agent is a removable filter. For an independent agent it identifies the list itself.
export function scheduleListHref(team: string, owner: string, history: boolean, agent?: string, status?: string) {
  return scopedPath("/schedules", team, {
    agent: (team ? agent : owner) || undefined, view: history ? "history" : undefined, status: status || undefined,
  });
}

export function chatTitle(text: string) {
  // Linked messages end in a collection reference. Rail subjects may have already
  // collapsed the line break or truncated the UUID. Never change the message.
  return text
    .replace(/\n\n[^\n]{1,120} ID: [a-fA-F0-9]{8}-[a-fA-F0-9-]{1,27}(?:\nSection: [a-z-]+)?$/, "")
    .replace(/\s+\p{Lu}[\p{L}\d-]*(?: [\p{Ll}\d-]+){0,3} ID: [a-fA-F0-9]{8}-[a-fA-F0-9-]{1,27}(?: Section: [a-z-]+)?$/u, "")
    .replace(/\[([^\]]+)\]\([^)]*(?:\)|$)/g, "$1")
    .replace(/<https?:\/\/[^|>]+\|([^>]+)>/g, "$1")
    .replace(/\*\*|__|`/g, "").replace(/@@+/g, "@").replace(/\s+/g, " ").trim();
}

export function recentTime(date: string, now: number) {
  const age = Math.max(0, now - Date.parse(date));
  if (age < 60000) return "now";
  if (age < 3600000) return Math.floor(age / 60000) + "m";
  if (age < 86400000) return Math.floor(age / 3600000) + "h";
  return new Date(date).toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

// Only restore local conversation and agent routes. Never follow arbitrary storage values.
export function chatPath(path: string | null, agents: string[]) {
  if (!path) return;
  const [route, hash] = path.split("#");
  if (hash && !/^[\w%/-]+$/.test(hash)) return;
  if (agents.some(id => route === "/chat/" + id) || /^\/s\/[a-f0-9-]{36}$/.test(route))
    return path;
}

// Record links may select an opaque UUID, never supply message text or send a turn.
export function recordFromHash(hash: string) {
  return /^#conversation\/record\/([a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})$/i.exec(hash)?.[1];
}

// Apply the same destination check when opening a draft and immediately before sending.
export function writableConversations(item: ResultItem, recipient: string) {
  return new Map(item.contributors.flatMap(c =>
    c.agent === recipient && c.conversationId && !c.readOnly ? [[c.conversationId, c.date] as const] : []));
}

// Two questions on the same record may have different audiences and source threads.
export function recordDraftKey(agent: string, table: string, item: string, recipient: string, conversation: string) {
  return JSON.stringify(["result-draft", agent, table, item, recipient, conversation]);
}

// A conversation can appear through multiple roles or have several active turns.
export function recentChats(rows: ActivitySummary[], visible: Set<string>) {
  const unique = new Map<string, ActivitySummary>();
  for (const row of rows) {
    if (row.kind !== "chat" || !row.conversationId || !visible.has(row.agentId)) continue;
    if (!unique.has(row.conversationId)) unique.set(row.conversationId, row);
    if (unique.size === 5) break;
  }
  return [...unique.values()];
}
