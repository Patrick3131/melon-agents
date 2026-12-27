import type { Definition } from "@melon/agent-contract";
import { collectionGroups, collectionLink } from "./collections";
import { teamHref, teamNames } from "./teams";

type Hint = { text: string; role?: string; skill?: string; href?: string };

export type Destination = {
  key: string;
  name: string;
  kind: "agent" | "collection" | "team";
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
  const collections: Destination[] = collectionGroups(agents).map(group => ({
    key: "collection/" + group.id, kind: "collection", name: group.name,
    href: "/collections/" + encodeURIComponent(group.id),
    groups: [...new Set(people.filter(p => group.agents.includes(p.agent!.id)).flatMap(p => p.groups))],
    purpose: group.audience,
    hints: group.views.map(({ agent, resource }) => ({
      text: resource.label ?? resource.name, href: collectionLink(agents, agent, resource.id),
    })),
  }));
  const teams: Destination[] = teamNames(agents).map(name => ({
    key: "team/" + name, kind: "team", name, href: teamHref(name), groups: [name],
    purpose: "Members, files and tables", hints: [],
  }));
  // Interleave suggestions so a large set of collections cannot hide every agent.
  return Array.from({ length: Math.max(collections.length, people.length) }, (_, index) =>
    [people[index], collections[index]].filter(Boolean)).flat().concat(teams);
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
  const primary = match(title) * 3 + match(main);
  const results: { item: Destination; score: number; href: string; hint?: Hint }[] = [];
  if (match(main) === terms.length)
    results.push({ item, score: primary + match(words(item.name)), href: item.href });
  if (!terms.length) return results;
  for (const hint of item.hints) {
    const role = item.agent?.roles?.find(r => r.id === hint.role);
    const value = words(hint.text);
    if (!match(value) || match([main, value, words(role?.name ?? "")].join(" ")) !== terms.length) continue;
    const hash = role ? "#role/" + encodeURIComponent(role.id) : "";
    const skill = hint.skill ? (role ? "/skills/" + encodeURIComponent(hint.skill) : "#skills") : "";
    const href = hint.href ?? item.href + hash + skill;
    const score = primary + match(value) + (hint.skill ? 1 : 0);
    const same = results.find(r => r.href === href);
    if (!same) results.push({ item, score, hint, href });
    else if (same.score < score) Object.assign(same, { score, hint });
  }
  if (mode === "browse" || !results.length) return results;
  // Keep one recipient, preferring a specific match over a parent's example.
  results.sort((a,b) => b.score - a.score);
  const best = results[0];
  return [best.hint ? results.find(r => r.hint?.role || r.hint?.skill) ?? best : best];
}

export function shortcuts(items: Destination[], pins: string[], recent: string[], limit: number) {
  const allowed = new Map(items.map(item => [item.key, item]));
  const keys = [...new Set([...pins, ...recent, ...allowed.keys()])];
  return keys.flatMap(key => allowed.get(key) ?? []).slice(0, limit);
}
