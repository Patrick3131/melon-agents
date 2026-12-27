import { specialistSummary, type Definition } from "@melon/agent-contract";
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
    if (agent) return scopedPath("/chat/" + encodeURIComponent(agent), team, { role, skill, intent:selection.intent === "schedule" ? "schedule" : undefined });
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

// A read-only view of the same public role descriptions used by the inspector.
export function teamMarkdown(name: string, agents: Definition[]) {
  const members = agents.filter(a => a.groups?.includes(name));
  const lines = ["# " + name];
  for (const agent of members) {
    const tools = new Set((agent.capabilities ?? []).map(t => t.service || t.label || t.name.replaceAll("_", " ")));
    const services = agent.behaviors?.filter(b => b.kind === "integration").map(b => b.name) ?? [];
    lines.push("", "## " + agent.name, agent.description);
    if (agent.dashboardChat || agent.conversation) lines.push("Ask directly in the dashboard.");
    else if (agent.channelOnly) lines.push("Reach via " + agent.channelOnly.channel + ".");
    for (const role of agent.roles ?? []) {
      if (role.kind !== "delegate") continue;
      lines.push("- " + role.name + " via " + agent.name + " — " + specialistSummary(role));
    }
    if (tools.size) lines.push("", "Tools include " + [...tools].slice(0, 6).join(", ") + ".");
    if (services.length) lines.push("Connections depend on the caller — " + services.join(", ") + ".");
    const skills = [...new Set([...(agent.skills ?? []), ...(agent.skillBundles ?? []).map(s => s.name)])];
    if (skills.length) lines.push("Skills include " + skills.slice(0, 6).join(", ") + ".");
  }
  const resources = teamResources(members);
  if (resources.length) lines.push("", "## Workspace");
  for (const { resource: r } of resources) lines.push("- " + (r.label ?? r.name) + " — " + r.audience + " · " + r.actions + " · " + r.storage);
  return lines.join("\n");
}
