"use client";
import type { Definition } from "@melon/agent-contract";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { teamHref } from "../../lib/teams";
import { collectionGroups, collectionLink } from "../../lib/collections";
import { ChatResults } from "../chat/chat-results";
import { Documents } from "./documents";
import s from "./collection-page.module.css";

export function CollectionPage({ agents, selected }: { agents: Definition[]; selected: string }) {
  const params = useSearchParams();
  const group = collectionGroups(agents).find(item => item.id === selected);
  const requested = params?.get("view");
  const record = params?.get("record") ?? undefined;
  const active = !requested && !record ? group?.views[0] : group?.views.find(v => v.resource.id === requested);
  if (!group || !active) return <p className={s.unavailable} role="status">Resource unavailable.</p>;
  const teams = [...new Set(agents.filter(a => group.agents.includes(a.id)).flatMap(a => a.groups ?? []))];
  const { agent, resource } = active;
  // Switch sheets within a single team. A shared item with several possible
  // teams keeps its own siblings, so we never guess the surrounding team.
  const peers = teams.length === 1 && !resource.folder
    ? collectionGroups(agents.filter(a => a.groups?.includes(teams[0]))).flatMap(g => g.views).filter(v => !v.resource.folder)
    : group.views;
  const base = "/collections/" + encodeURIComponent(group.id);
  const href = base + "?" + new URLSearchParams({ view: resource.id });
  const draft = params?.get("draft") ?? undefined;
  return <section className={s.page} aria-label={group.name}>
    <header className={s.heading}>
      <div>
        {teams.map(name => <Link className={s.team} key={name} href={teamHref(name)}>{name}</Link>)}
        <h1>{resource.label ?? group.name}</h1>
        <div className={s.access}>{resource.audience} · {resource.actions} · {resource.storage}</div>
      </div>
      {record === undefined && peers.length > 1 && <div className={s.views} role="group" aria-label={resource.folder ? "Folders" : "Tables"}>
        {peers.map(v => {
          const link = collectionLink(agents, v.agent, v.resource.id)!;
          return <Link key={link} href={link} prefetch={false} aria-current={href === link ? "page" : undefined}>
            {v.resource.label ?? v.resource.name}
          </Link>;
        })}
      </div>}
      {record !== undefined && <Link prefetch={false} className={s.all} href={href}>View all</Link>}
    </header>
    {resource.folder ?
      <div key={href} className={s.files} data-workspace=""><Documents agent={agent} folder={resource.folder} /></div> :
      <ChatResults key={JSON.stringify([href, record, draft])} agent={agent} resource={resource} target={record}
        href={href} draft={draft} />}
  </section>;
}
