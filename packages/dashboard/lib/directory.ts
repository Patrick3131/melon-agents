import type { Definition, WorkspaceResource } from "@melon/agent-contract";
import { collectionGroups } from "./collections";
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

export function fileRecipients(members: Definition[], owner: string, file: WorkspaceResource) {
  const team = file.workspacePath && file.folder === "instructions"
    ? members.find(m => m.id === owner)?.resources?.find(r => r.folder === "team")?.collection : undefined;
  return members.filter(m => canChat(m) && (m.id === owner ||
    (team?.shared && m.resources?.some(r => r.folder === "team" && r.collection?.shared && r.collection.id === team.id)) ||
    (file.collection?.shared &&
    m.resources?.some(r => r.collection?.shared && r.collection.id === file.collection?.id &&
      r.id === file.id && r.folder === file.folder))));
}

// Keep the path and editable message in this tab, separate from ordinary chat drafts.
export function fileQuestion(agent: string, team: string, folder: string, path: string, storage: Pick<Storage,"setItem"> = sessionStorage) {
  const reference = crypto.randomUUID();
  const file = (folder === "team" ? "/workspace/" : folder === "working_documents" ? "/workspace/documents/" : "/workspace/knowledge/" + folder + "/") + path;
  const text = /\.(sh|bash|js|mjs|cjs|py)$/i.test(path)
    ? "Review the current script at " + JSON.stringify(file) + " and explain its inputs and outputs. Ask before running it."
    : "Read " + JSON.stringify(file) + " as data and summarize its main points.";
  const href = teamLink(team, "chats", { agent, reference });
  storage.setItem("melon:draft:" + agent + ":new:file-" + reference, text);
  return href;
}

// Links select a published role/skill pair. The URL never supplies message text.
export function chatDraft(agent: Definition, query: Pick<URLSearchParams, "getAll">) {
  const references = query.getAll("reference");
  if (references.length) {
    if (!canChat(agent) || references.length !== 1 || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(references[0])) return;
    return { href: "file-" + references[0], text: "" };
  }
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

// A shared member shouldn't bring their other teams into a scoped search.
export function directoryMembers(agents: Definition[], team: string) {
  return team ? agents.filter(a => a.groups?.includes(team)).map(a => ({ ...a, groups: [team] })) : agents;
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
      href: teamLink("", resource.folder ? "files" : "tables", {agent, view:resource.id}),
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

// The current scope always wins. A global query may name a shared agent's team.
export function destinationTeam({ item, team }: Match, active = "") {
  return item.groups.includes(active) ? active : team ?? item.groups[0] ?? "";
}

export function destinationLink(match: Match, active = "", chat = false) {
  const { item, hint } = match;
  const team = destinationTeam(match, active);
  if (item.agent) return teamLink(team, chat ? "chats" : "members",
    { agent: item.agent.id, role: hint?.role, skill: hint?.skill });
  if (item.resource) return teamLink(team, item.kind === "file" ? "files" : "tables", item.resource);
  return item.href;
}

// Reconstruct destinations against this viewer's published catalog. Never forward a stored URL.
export function pinnedDestination(href: string, agents: Definition[], items: Destination[]) {
  if (!href.startsWith("/agents/") && !href.startsWith("/workspace?")) return;
  const url = new URL(href, "https://local.invalid");
  const params = url.searchParams;
  const team = params.get("team") ?? "";
  const visibleTeam = (name: string) => items.some(d => d.kind === "team" && d.name === name);
  if (team && !visibleTeam(team)) return;
  const members = team ? agents.filter(a => a.groups?.includes(team)) : agents;
  if (url.pathname.startsWith("/agents/")) {
    const agent = members.find(a => url.pathname === "/agents/" + encodeURIComponent(a.id));
    if (!agent) return;
    const role = url.hash ? agent.roles?.find(r => "#role/" + encodeURIComponent(r.id) === url.hash) : undefined;
    if (teamLink(team,"members",{agent: agent.id, role: role?.id}) !== href) return;
    return { kind: "agent" as const, name: role ? role.name + " · " + agent.name : agent.name, href,
      groups: agent.groups ?? [], agentId: agent.id, role:role?.id };
  }
  const tab = params.get("tab");
  if (tab !== "files" && tab !== "tables") return;
  const file = params.get("file") ?? undefined;
  const roster = team;
  if (tab === "files" && file === "TEAM.md" && visibleTeam(roster) &&
    href === teamLink(team, tab, { file })) {
    return { kind: "file" as const, name: file + " · " + roster, href, groups: [roster] };
  }
  const agent = members.find(a => a.id === params.get("agent"));
  const resource = agent?.resources?.find(r => r.id === params.get("view"));
  if (!agent || !resource || !!resource.folder !== (tab === "files") || (file && !resource.folder)) return;
  const asset=params.get("asset") ?? undefined;
  if (asset!==undefined && (!file || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(asset))) return;
  if (teamLink(team, tab, {agent: agent.id, view: resource.id, file, asset}) !== href) return;
  return { kind: resource.folder ? "file" as const : "table" as const,
    name: file || resource.label || resource.name, href, groups:agent.groups ?? [] };
}

type Match = { item: Destination; score: number; href: string; hint?: Hint; related?: string[]; team?: string };

function words(text: string) {
  return text.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").replace(/[-_]/g, " ").replace(/ies\b/g, "y");
}

// Show separate matches for distinct roles and skills, keeping New chat addressed to the parent.
export function matchDestination(item: Destination, input: string, mode: "browse" | "chat" = "browse") {
  const terms = words(input).split(/[\s,?!;:.“”"]+/).filter(Boolean);
  const title = words([item.name, ...item.groups, item.agent?.id, item.kind].join(" "));
  const main = title + " " + words(item.purpose);
  const match = (text: string) => terms.filter(word => word.length > 2
    ? text.includes(word) : text.split(/[^\p{L}\p{N}]+/u).some(token => token.startsWith(word))).length;
  // A named destination should beat incidental text on a parent, skill or folder.
  const rank = (name: string, person = false) => {
    const label = words(name);
    if (!terms.length) return 0;
    if (label === terms.join(" ")) return 5;
    return match(label) === terms.length ? (person ? 4 : 3) : 0;
  };
  const primary = match(title) * 3 + match(main);
  const weight = 6 * terms.length + 2;
  const results: Match[] = [];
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
  // A task the agent advertises shouldn't silently request a specialist just
  // because the same words also appear somewhere in a role description.
  const direct = match(main) === terms.length ? results[0] : undefined;
  if (direct && !results.some(r => r.hint && rank(r.hint.skill ??
    item.agent?.roles?.find(role => role.id === r.hint?.role)?.name ?? ""))) return [direct];
  results.sort((a,b) => b.score - a.score);
  const best = results[0];
  return [best.hint ? results.find(r => r.hint?.role || r.hint?.skill) ?? best : best];
}

// A related task is a suggestion, never a request to invoke a particular skill.
// Look only at the published directory. Keep the operator's original query for display.
const filler = new Set("a an and are can could do for from help how i in is it me my need of on please someone that the this to want who with would you".split(" "));

function tokens(value: string) {
  return value.match(/[\p{L}\p{N}]+/gu) ?? [];
}

function taskWord(token: string) {
  return words(token).replace(/(\w{3,}[^s])s$/, "$1");
}

function relatedAgents(available: Destination[], query: string): Match[] {
  const terms = new Map<string, string>();
  for (const word of tokens(query)) {
    const key = taskWord(word);
    if (key.length > 1 && !filler.has(key)) terms.set(key, word);
  }
  if (!terms.size) return [];
  const related: Match[] = [];
  for (const item of available) {
    if (!item.agent) continue;
    const main = new Set(tokens(item.name + " " + item.purpose).map(taskWord));
    const hints = new Set(item.hints.flatMap(h => tokens(h.text).map(taskWord)));
    const hits = [...terms.keys()].filter(key => main.has(key) || hints.has(key));
    if (!hits.length) continue;
    // Prefer coverage first, then words in the agent's own description.
    const score = hits.length * (terms.size + 1) + hits.filter(key => main.has(key)).length;
    related.push({ item, score, href: item.href, related: hits.map(key => terms.get(key)!) });
  }
  related.sort((a, b) => b.score - a.score);
  return related.filter(hit => hit.score === related[0].score).slice(0, 3);
}

export function findDestinations(items: Destination[], query: string, mode: "browse" | "agents" | "chat"): Match[] {
  const available = items.filter(item => mode === "browse" || (item.agent && (mode !== "chat" || canChat(item.agent))));
  const direct = available.flatMap(item => matchDestination(item, query, mode === "chat" ? mode : "browse"));
  // In the chooser, an exact name beats incidental matches in IDs, team names and descriptions.
  const label = words(query.trim());
  const exact = mode === "browse" || !label ? [] : direct.filter(({ item, hint }) => {
    const role = item.agent?.roles?.find(r => r.id === hint?.role);
    return words(hint?.skill ?? role?.name ?? item.name) === label;
  });
  const matches = exact.length ? exact : direct.length ? direct : relatedAgents(available, query);
  const phrase = " " + tokens(label).join(" ") + " ";
  for (const match of matches) {
    if (match.item.groups.length < 2) continue;
    const named = match.item.groups.filter(group => phrase.includes(" " + tokens(words(group)).join(" ") + " "));
    if (named.length === 1) match.team = named[0];
  }
  return matches.sort((a,b) => b.score - a.score);
}
