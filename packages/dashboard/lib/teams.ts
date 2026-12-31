import { renderTeam, type Definition } from "@melon/agent-contract";
import { collectionGroups } from "./collections";

export function scopedPath(path: string, team = "", values: Record<string, string | undefined> = {}) {
  const params = new URLSearchParams();
  if (team) params.set("team", team);
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined && key !== "team") params.set(key, value);
  }
  return path + (params.size ? "?" + params : "");
}

export function teamHref(name: string) {
  return scopedPath("/activity", name);
}

// A direct link uses the published owner. An explicit, invalid scope must never
// fall back to a reader over the full catalog.
export function resolveScope(agents: Definition[], requested: string, owner?: string) {
  const agent = agents.find(a => a.id === owner);
  const team = requested || agent?.groups?.[0] || "";
  const solo = !team ? agent : undefined;
  const members = team ? agents.filter(a => a.groups?.includes(team)) : solo ? [solo] : agents;
  return { team, solo, members, valid: (!owner || !!agent && members.includes(agent)) && (!team || members.length > 0) };
}

export function teamLink(team: string, tab: "members" | "files" | "tables" | "chats",
  selection: Record<string, string | undefined> = {}) {
  const { agent, chat, role, skill } = selection;
  if (tab === "members" && agent) {
    const hash = role ? "#role/" + encodeURIComponent(role) : "";
    const detail = skill ? (hash ? "/skills/" : "#skills/") + encodeURIComponent(skill) : "";
    return scopedPath("/agents/" + encodeURIComponent(agent), team) + hash + detail;
  }
  if (tab === "chats") {
    if (chat) return scopedPath("/s/" + encodeURIComponent(chat), team);
    if (agent) return scopedPath("/chat/" + encodeURIComponent(agent), team, { role, skill, reference:selection.reference, intent:selection.intent === "schedule" ? "schedule" : undefined });
    return scopedPath("/activity", team, {type:"chats"});
  }
  return tab === "members" ? teamHref(team) : scopedPath("/workspace", team, { tab, ...selection });
}

export function teamNames(agents: Definition[]) {
  return [...new Set(agents.flatMap(agent => agent.groups ?? []))].sort((a,b) => a.localeCompare(b));
}

// Use only the authorized members' published resources. Group labels grant no access.
export function teamResources(members: Definition[]) {
  return collectionGroups(members).flatMap(group => group.views);
}

export function teamMarkdown(name: string, agents: Definition[]) {
  const members = agents.filter(agent => agent.groups?.includes(name));
  return renderTeam(name, members, teamResources(members).map(({ resource }) => resource));
}

// Recognize explicit workspace references only. Keep punctuation outside the link
// and never treat part of an external URL as an agent document.
export function workspaceReferences(text: string, resolve: (value: string) => string | undefined) {
  const pattern = /(?<![^\s("'\x60])(?:\/workspace\/|(?:documents|knowledge\/[a-z0-9_-]+)\/)[\p{L}\p{M}\p{N}_.~%+\/-]*[\p{L}\p{N}_~-](?=$|[\s'",;:!?)\x60]|\.(?:\s|$))/gu;
  const parts: (string | { href: string; label: string })[] = [];
  let start = 0;
  for (const match of text.matchAll(pattern)) {
    const href = resolve(match[0]);
    if (!href) continue;
    parts.push(text.slice(start, match.index), { href, label: match[0] });
    start = match.index + match[0].length;
  }
  parts.push(text.slice(start));
  return parts;
}

// Resolve a legacy workspace reference only within the original contributor's
// catalog. Sharing a finding does not make its canonical reader the file owner.
export function workspaceFileHref(team: string, members: Definition[], agent: string | undefined, value: string) {
  const owner = members.find(member => member.id === agent);
  const match = /^(?:\/workspace\/)?(documents|knowledge\/([a-z0-9_-]+))\/(.+)$/.exec(value);
  if (!owner) return;
  const root = owner.resources?.find(r => r.folder === "team");
  const source = match ? match[2] ?? "working_documents" : "team";
  const raw = match?.[3] ?? (root && value.startsWith("/workspace/") ? value.slice(11) : undefined);
  if (!raw) return;
  let file: string;
  try {
    if (/%(?:2f|5c)/i.test(raw)) return;
    file = decodeURIComponent(raw);
  } catch { return; }
  if (/[\x00-\x1f]/.test(file)) return;
  if (file.split("/").some(part => !part || part === "." || part === ".." || part.includes("\\"))) return;
  if (root && source === "team") {
    const connected = members.flatMap(m => (m.resources ?? []).map(r => ({ agent: m.id, ...r })))
      .filter(r => r.workspacePath && (r.singleFile ? file === r.workspacePath : file.startsWith(r.workspacePath + "/")))
      .sort((a,b) => b.workspacePath!.length - a.workspacePath!.length)[0];
    if (connected) return teamLink(team, "files", { agent: connected.agent, view: connected.id,
      file: connected.singleFile ?? file.slice(connected.workspacePath!.length + 1) });
  }
  const resource = owner.resources?.find(r => r.folder === source);
  // A retired view may have a server-side redirect. The API checks its destination.
  if (!resource && root && match) return teamLink(team, "files", { agent, view: "folder-" + source, file });
  if (!resource || (resource.singleFile && resource.singleFile !== file)) return;
  return teamLink(team, "files", { agent, view: resource.id, file });
}
