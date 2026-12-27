import type { Definition } from "@melon/agent-contract";
import { collectionGroups, collectionLink } from "./collections";
import { teamHref, teamLink, teamNames } from "./teams";

export type PinKind = "agent" | "file" | "table";
type Hint = { text: string; role?: string; skill?: string; href?: string };

export type Destination = {
  key: string;
  name: string;
  kind: PinKind | "team";
  resource?: { agent: string; view: string };
  href: string;
  groups: string[];
  purpose: string;
  agent?: Definition;
  hints: Hint[];
};

export const canChat = (agent: Definition) => Boolean(agent.dashboardChat || agent.conversation);

// An authorized transcript can belong to an agent that only accepts external requests.
export function conversationChoices(agents: Definition[], section: "s" | "chat") {
  return section === "s" ? agents : agents.filter(agent => canChat(agent) || agent.channelOnly);
}

export function chatHref(agent: Definition, hint?: Pick<Hint, "role" | "skill">) {
  const query = new URLSearchParams();
  if (hint?.role) query.set("role", hint.role);
  if (hint?.skill) query.set("skill", hint.skill);
  return "/chat/" + encodeURIComponent(agent.id) + (query.size ? "?" + query : "");
}

// Links select a published role/skill pair. The URL never supplies message text.
export function chatDraft(agent: Definition, query: Pick<URLSearchParams, "getAll">) {
  const roles = query.getAll("role");
  const skills = query.getAll("skill");
  if ((!roles.length && !skills.length) || roles.length > 1 || skills.length > 1 || !canChat(agent)) return;
  const hint = agentHints(agent).find(h => h.role === roles[0] && h.skill === skills[0]);
  if (!hint) return;
  const role = agent.roles?.find(r => r.id === hint.role && r.kind === "delegate");
  const skill = hint.skill?.replace(/[-_]/g, " ");
  if (!role && !skill) return;
  const request = role
    ? "Please involve " + role.name + (skill ? " and use the " + skill + " skill" : "")
    : "Please use the " + skill + " skill";
  return { href: chatHref(agent, hint), text: request + " for this request.\n\n" };
}

export function agentLabels(agents: Definition[]) {
  const labels = new Map<string, string>();
  for (const [name, group] of Map.groupBy(agents, a => a.name)) {
    for (const a of group) {
      const team = a.groups?.join(", ");
      const duplicate = group.some(b => b !== a && b.groups?.join(", ") === team);
      const suffix = [team, (!team || duplicate) && a.id].filter(Boolean).join(" · ");
      labels.set(a.id, group.length > 1 ? name + " · " + suffix : name);
    }
  }
  return labels;
}

function agentHints(agent: Definition): Hint[] {
  const skills = new Set(agent.skills);
  const hints: Hint[] = [...(agent.examples ?? []), ...(agent.channelOnly?.examples ?? [])].map(text => ({ text }));
  for (const role of agent.roles ?? []) {
    if (role.kind !== "lead") hints.push({ text: [role.name, role.description].filter(Boolean).join(" · "), role: role.id });
    const guides = role.skills ?? agent.skillBundles?.filter(bundle => Object.hasOwn(bundle.guides, role.id)).map(b => b.name);
    for (const skill of guides ?? []) {
      skills.delete(skill);
      hints.push({ text: skill, role: role.id, skill });
    }
  }
  for (const skill of skills) hints.push({ text: skill, skill });
  return hints;
}

export function directory(agents: Definition[]): Destination[] {
  const people: Destination[] = agents.map(agent => ({
    key: "agent/" + agent.id, name: agent.name, kind: "agent", agent,
    href: "/agents/" + encodeURIComponent(agent.id),
    groups: agent.groups ?? [], purpose: agent.description,
    hints: agentHints(agent),
  }));
  const resources: Destination[] = collectionGroups(agents).flatMap(group =>
    group.views.map(({ agent, resource }) => ({
      key: JSON.stringify([group.id, resource.id]),
      kind: resource.folder ? "file" as const : "table" as const,
      name: resource.label ?? resource.name,
      href: collectionLink(agents, agent, resource.id)!,
      groups: agents.find(a => a.id === agent)?.groups ?? [],
      purpose: [group.name, resource.audience].join(" · "),
      resource: { agent, view: resource.id }, hints: [],
    })));
  const teams: Destination[] = teamNames(agents).map(name => ({
    key: "team/" + name, kind: "team", name, href: teamHref(name), groups: [name],
    purpose: "Members, files, tables and chats", hints: [],
  }));
  return [...people, ...teams, ...resources];
}

// Preserve a known team when possible. A multi-team or standalone result can
// also open the inspector directly without inventing a team assignment.
export function destinationLink(match: ReturnType<typeof matchDestination>[number], active?: string, chat = false) {
  const { item, hint, href } = match;
  const team = active && item.groups.includes(active) ? active : item.groups.length === 1 ? item.groups[0] : undefined;
  if (item.agent) {
    if (!team) return chat ? chatHref(item.agent, hint) : href;
    return teamLink(team, chat ? "chats" : "members", { agent: item.agent.id, role: hint?.role, skill: hint?.skill });
  }
  if (item.resource && team) return teamLink(team, item.kind === "file" ? "files" : "tables", item.resource);
  return href;
}

// Local pins store destinations only. Reconstruct labels from this viewer's
// directory and never forward an arbitrary stored URL.
export function pinnedDestination(href: string, agents: Definition[], items: Destination[]) {
  const direct = items.find(d => d.kind !== "team" && d.href === href);
  if (direct) return direct;
  if (!href.startsWith("/teams/")) return;
  const [path, query] = href.split("?");
  const team = items.find(d => d.kind === "team" && d.href === path)?.name;
  if (!team) return;
  const params = new URLSearchParams(query);
  const tab = params.get("tab");
  const file = params.get("file");
  const agentId = params.get("agent");
  const agent = agents.find(a => a.id === agentId && a.groups?.includes(team));
  if (tab === "files" && !agentId && file === "TEAM.md" && href === teamLink(team, tab, { file })) {
    return { kind: "file" as const, name: file, href, groups: [team] };
  }
  if (!agent) return;
  const roleId = params.get("role");
  if (tab === "members") {
    const role = roleId && agent.roles?.find(r => r.id === roleId);
    if (roleId && !role) return;
    if (teamLink(team, tab, {agent: agent.id, role: roleId ?? undefined}) !== href) return;
    return { kind: "agent" as const, name: role ? role.name + " · " + agent.name : agent.name, href, groups: [team] };
  }
  if (tab !== "files" && tab !== "tables") return;
  const resource = agent.resources?.find(r => r.id === params.get("view"));
  if (!resource || !!resource.folder !== (tab === "files") || (file && !resource.folder)) return;
  if (teamLink(team, tab, {agent: agent.id, view: resource.id, file: file ?? undefined}) !== href) return;
  return { kind: resource.folder ? "file" as const : "table" as const,
    name: file || resource.label || resource.name, href, groups: [team] };
}

function words(text: string) {
  return text.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").replace(/[-_]/g, " ").replace(/ies\b/g, "y");
}

// Show separate matches for distinct roles and skills, keeping New chat addressed to the parent.
export function matchDestination(item: Destination, input: string, mode: "browse" | "chat" = "browse") {
  const terms = words(input).trim().split(/\s+/).filter(Boolean);
  const title = words([item.name, ...item.groups, item.agent?.id, item.kind].join(" "));
  const main = title + " " + words(item.purpose);
  const match = (text: string) => terms.filter(word => text.includes(word)).length;
  // A named destination should beat incidental text on a parent, skill or folder.
  const rank = (name: string, person = false) => {
    const label = words(name);
    if (!terms.length) return 0;
    if (label === terms.join(" ")) return 5;
    return match(label) === terms.length ? (person ? 4 : 3) : 0;
  };
  const primary = match(title) * 3 + match(main);
  const weight = 6 * terms.length + 2;
  const results: { item: Destination; score: number; href: string; hint?: Hint }[] = [];
  if (match(main) === terms.length)
    results.push({ item, score: weight * rank(item.name, !!item.agent) + primary + match(words(item.name)), href: item.href });
  if (!terms.length) return results;
  for (const hint of item.hints) {
    const role = item.agent?.roles?.find(r => r.id === hint.role);
    const value = words(hint.text);
    if (!match(value) || match([main, value, words(role?.name ?? "")].join(" ")) !== terms.length) continue;
    const hash = role ? "#role/" + encodeURIComponent(role.id) : "";
    const skill = hint.skill ? (role ? "/skills/" + encodeURIComponent(hint.skill) : "#skills") : "";
    const href = hint.href ?? item.href + hash + skill;
    const label = hint.skill ?? role?.name ?? "";
    if (mode === "browse" && role?.kind === "delegate" && hint.skill && rank(role.name) && rank(label) < 5) continue;
    const score = weight * rank(label, !!role && !hint.skill) + primary + match(value) + (hint.skill ? 1 : 0);
    const same = results.find(r => r.href === href);
    if (!same) results.push({ item, score, hint, href });
    else if (same.score < score) Object.assign(same, { score, hint });
  }
  if (mode === "browse") {
    // When several skills under one specialist match a broad query, show the
    // specialist once. Keep specific skill matches directly addressable.
    for (const role of item.agent?.roles ?? []) {
      if (role.kind !== "delegate") continue;
      const skills = results.filter(r => r.hint?.role === role.id && r.hint.skill);
      if (skills.length < 2) continue;
      const specialist = item.hints.find(h => h.role === role.id && !h.skill);
      if (!specialist) continue;
      if (!results.some(r => r.hint === specialist)) results.push({
        item, hint: specialist, score: weight * 2, href: item.href + "#role/" + encodeURIComponent(role.id),
      });
      for (const skill of skills) {
        if (words(skill.hint!.skill!) !== terms.join(" ")) results.splice(results.indexOf(skill), 1);
      }
    }
    const namedRole = results.some(r => r.hint?.role && !r.hint.skill && r.score >= weight * 4);
    return namedRole ? results.filter(r => !r.hint || r.hint.role || r.hint.skill) : results;
  }
  if (!results.length) return results;
  // Keep one recipient, preferring a specific match over a parent's example.
  results.sort((a,b) => b.score - a.score);
  const best = results[0];
  return [best.hint ? results.find(r => r.hint?.role || r.hint?.skill) ?? best : best];
}
