"use client";
import type { Definition } from "@melon/agent-contract";
import { useSearchParams } from "next/navigation";
import { collectionGroups } from "../../lib/collections";
import { ChatResults } from "../chat/chat-results";
import { Documents } from "./documents";
import s from "./collection-page.module.css";

export function CollectionPage({ agents, selected }: { agents: Definition[]; selected: string }) {
  const params = useSearchParams();
  const group = collectionGroups(agents).find(item => item.id === selected);
  const requested = params?.get("view");
  const record = params?.get("record") ?? undefined;
  const active = !requested && !record ? group?.views[0] : group?.views.find(v => v.resource.id === requested);
  if (!group || !active) return <p className={s.unavailable} role="status">Collection unavailable.</p>;
  const { agent, resource } = active;
  const base = "/collections/" + encodeURIComponent(group.id);
  const href = base + "?" + new URLSearchParams({ view: resource.id });
  const draft = params?.get("draft") ?? undefined;
  return <section className={s.page} aria-label={group.name}>
    <header className={s.heading}>
      <div>
        <h1>{group.name}</h1>
        <details className={s.access}>
          <summary>{resource.audience}</summary>
          <div>{resource.actions}<small>{resource.storage}</small></div>
        </details>
      </div>
      {group.views.length > 1 && <div className={s.views} role="group" aria-label={group.name + " views"}>
        {group.views.map(({ resource: item }) => <button key={item.id} type="button" aria-pressed={item.id === resource.id}
          onClick={() => history.replaceState(null, "", base + "?" + new URLSearchParams({ view: item.id }))}>
          {item.label ?? item.name}
        </button>)}
      </div>}
      {record !== undefined && <button className={s.all} onClick={() => history.replaceState(null, "", href)}>View all</button>}
    </header>
    {resource.folder ?
      <div key={href} className={s.files} data-workspace=""><Documents agent={agent} folder={resource.folder} /></div> :
      <ChatResults key={JSON.stringify([href, record, draft])} agent={agent} resource={resource} target={record}
        href={href} draft={draft} />}
  </section>;
}
