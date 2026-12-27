"use client";
import type { Definition } from "@melon/agent-contract";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect } from "react";
import Link from "next/link";
import { teamLink } from "../../lib/teams";
import { collectionGroups } from "../../lib/collections";

// Resolve shared record links against the authorized catalog before opening the explorer.
export function CollectionPage({ agents, selected }: { agents: Definition[]; selected: string }) {
  const params = useSearchParams();
  const router = useRouter();
  const group = collectionGroups(agents).find(item => item.id === selected);
  const requested = params?.get("view");
  const draft = params?.get("draft") ?? undefined;
  const record = params?.get("record") ?? draft;
  const active = !requested && !record ? group?.views[0] : group?.views.find(v => v.resource.id === requested);
  const owner = agents.find(a => a.id === active?.agent);
  const scopes = owner?.groups?.length ? owner.groups : [""];
  const destinations = active && owner ? scopes.map(name => ({
    name, href:teamLink(name, active.resource.folder ? "files" : "tables", {
      agent:owner.id, view:active.resource.id, record, draft,
    }),
  })) : [];
  const href = destinations.length === 1 ? destinations[0].href : undefined;
  useEffect(() => {
    if (href) router.replace(href + window.location.hash);
  }, [router, href]);
  if (!destinations.length || href) return <p role="status">{href ? "Opening workspace…" : "Resource unavailable."}</p>;
  return <section className="run-page">
    <h1>Choose a workspace</h1>
    {destinations.map(({name,href}) => <p key={href}><Link className="result-link" href={href}>{name}</Link></p>)}
  </section>;
}
