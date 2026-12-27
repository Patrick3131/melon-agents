import type { Definition } from "@melon/agent-contract";
import { collectionGroups } from "./collections";

export function teamHref(name: string) {
  return "/teams/" + encodeURIComponent(name);
}

export const teamTabs = ["members", "files", "tables", "chats"] as const;
export type TeamTab = typeof teamTabs[number];

export function teamTab(value?: string | null): TeamTab {
  return teamTabs.find(tab => tab === value) ?? "members";
}

export function teamLink(team: string, tab: TeamTab, selection: Record<string, string | undefined> = {}) {
  const query = new URLSearchParams({ tab });
  for (const [key, value] of Object.entries(selection)) {
    if (value !== undefined && key !== "tab") query.set(key, value);
  }
  return teamHref(team) + "?" + query;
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
      lines.push("- " + role.name + " via " + agent.name + " — " + role.description.split(/(?<=\.)\s/, 1)[0]);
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
