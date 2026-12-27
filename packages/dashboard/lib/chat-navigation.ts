import type { ActivitySummary, ResultItem } from "@melon/agent-contract";
import { teamLink } from "./teams";

export function activityChatHref(
  row: Pick<ActivitySummary, "conversationId" | "turnId">, groups: string[] = [], selected?: string,
) {
  if (!row.conversationId) return;
  const team = selected && groups.includes(selected) ? selected : groups.length === 1 ? groups[0] : undefined;
  const href = team ? teamLink(team, "chats", { chat: row.conversationId })
    : "/s/" + encodeURIComponent(row.conversationId);
  return href + (row.turnId ? "#turn-" + encodeURIComponent(row.turnId) : "");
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
