import type { Definition } from "@melon/agent-contract";
import { collectionGroups } from "./collections";

export type Destination = {
  key: string;
  name: string;
  kind: "agent" | "collection";
  href: string;
  groups: string[];
  purpose: string;
  agent?: Definition;
  hints: { text: string; role?: string }[];
};

export const canChat = (agent: Definition) => Boolean(agent.dashboardChat || agent.conversation);
export const chatHref = (agent: Definition) => "/chat/" + encodeURIComponent(agent.id);

export function directory(agents: Definition[]): Destination[] {
  const people: Destination[] = agents.map(agent => ({
    key: "agent/" + agent.id, name: agent.name, kind: "agent", agent,
    href: "/agents/" + encodeURIComponent(agent.id),
    groups: agent.groups ?? [], purpose: agent.description,
    hints: [
      ...[...(agent.examples ?? []), ...(agent.channelOnly?.examples ?? [])].map(text => ({ text })),
      ...(agent.roles ?? []).map(role => ({ text: [role.name, role.description].filter(Boolean).join(" · "), role: role.id })),
      ...(agent.skills ?? []).map(text => ({ text })),
    ],
  }));
  const collections: Destination[] = collectionGroups(agents).map(group => ({
    key: "collection/" + group.id, kind: "collection", name: group.name,
    href: "/collections/" + encodeURIComponent(group.id),
    groups: [...new Set(people.filter(p => group.agents.includes(p.agent!.id)).flatMap(p => p.groups))],
    purpose: group.audience,
    hints: group.views.map(view => ({ text: view.resource.name })),
  }));
  // Interleave suggestions so a large set of collections cannot hide every agent.
  return Array.from({ length: Math.max(collections.length, people.length) }, (_, index) =>
    [people[index], collections[index]].filter(Boolean)).flat();
}

function words(text: string) {
  return text.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").replace(/ies\b/g, "y");
}

export function matchDestination(item: Destination, input: string) {
  const terms = words(input).trim().split(/\s+/).filter(Boolean);
  const title = words([item.name, ...item.groups, item.agent?.id, item.kind].join(" "));
  const main = title + " " + words(item.purpose);
  const extra = item.hints.map(hint => ({ hint, value: words(hint.text) }));
  const match = (text: string) => terms.filter(word => text.includes(word)).length;
  if (match([main, ...extra.map(h => h.value)].join(" ")) < terms.length) return;
  const best = extra.map(h => ({ ...h.hint, score: match(h.value) })).sort((a, b) => b.score - a.score)[0];
  return { item, score: match(title) * 3 + match(main) + (best?.score ?? 0),
    hint: best?.score && best.score >= match(words(item.purpose)) ? best : undefined };
}

export function shortcuts(items: Destination[], pins: string[], recent: string[], limit: number) {
  const allowed = new Map(items.map(item => [item.key, item]));
  const keys = [...new Set([...pins, ...recent, ...allowed.keys()])];
  return keys.flatMap(key => allowed.get(key) ?? []).slice(0, limit);
}
