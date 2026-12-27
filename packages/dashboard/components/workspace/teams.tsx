"use client";

import type { Definition } from "@melon/agent-contract";
import { useQueries } from "@tanstack/react-query";
import { ChevronRight, FileText, Folder, MessageSquarePlus, Table2, Users } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { api } from "../../lib/api";
import { collectionLink } from "../../lib/collections";
import { canChat, chatHref } from "../../lib/directory";
import { teamHref, teamMarkdown, teamNames, teamResources } from "../../lib/teams";
import { definitionHref } from "../../lib/utils";
import s from "./teams.module.css";

function Members({ agents }: { agents: Definition[] }) {
  return <ul>{agents.map(agent => {
    const specialists = agent.roles?.filter(r => r.kind === "delegate") ?? [];
    return <li key={agent.id}>
      <div className={s.line}>
        <Link className={s.row} href={definitionHref(agent.id)} prefetch={false}>
          <span className={s.initials} aria-hidden>{agent.name.split(/\s+/).slice(0, 2).map(p => p[0]).join("")}</span>
          <span className={s.grow}><strong>{agent.name}</strong><span>{agent.description}</span></span>
          <ChevronRight size={15} aria-hidden />
        </Link>
        {canChat(agent) && <Link className={s.chat} href={chatHref(agent)} prefetch={false}
          aria-label={"New chat with " + agent.name}><MessageSquarePlus size={16} aria-hidden /></Link>}
      </div>
      {!!specialists.length && <div className={s.specialists}>
        <span>Specialists</span>
        {specialists.map(role => <Link key={role.id} prefetch={false}
          href={definitionHref(agent.id) + "#role/" + encodeURIComponent(role.id)}
          aria-label={role.name + " with " + agent.name}>{role.name}</Link>)}
      </div>}
    </li>;
  })}</ul>;
}

function Roster({ name, members }: { name: string; members: Definition[] }) {
  // Fetch full profiles only while reading the generated document. No live MCP calls.
  const profiles = useQueries({ queries: members.map(member => ({
    queryKey: ["definition", member.id],
    queryFn: ({ signal }: { signal: AbortSignal }) => api<Definition[]>("catalog?agent=" + encodeURIComponent(member.id), { signal }),
    staleTime: 0,
  })) });
  if (profiles.some(p => p.isError)) return <p role="alert">Team details are unavailable. Reopen to retry.</p>;
  if (profiles.some(p => p.isFetching)) return <p role="status">Reading team details…</p>;
  const authorized = profiles.flatMap((p, i) => p.data?.filter(d => d.id === members[i].id) ?? []);
  const text = teamMarkdown(name, authorized);
  return <div className={s.document}>
    <a download="TEAM.md" href={"data:text/markdown;charset=utf-8," + encodeURIComponent(text)}>Download TEAM.md</a>
    <pre>{text}</pre>
  </div>;
}

function Workspace({ name, members }: { name: string; members: Definition[] }) {
  const [open, toggle] = useState(false);
  const resources = teamResources(members);
  const files = resources.filter(v => v.resource.folder);
  const tables = resources.filter(v => !v.resource.folder);
  const links = (views: typeof resources) => [...Map.groupBy(views, v => v.resource.audience)].map(([audience, group]) =>
    <div key={audience}>
      <p className={s.access}>{audience}</p>
      {group.map(({ agent, resource }) => {
        const Icon = resource.folder ? Folder : Table2;
        const href = collectionLink(members, agent, resource.id)!;
        return <Link key={href} href={href} prefetch={false} className={s.resource}>
          <Icon size={16} aria-hidden />
          <span className={s.grow}>{resource.label ?? resource.name}</span>
          <span className={s.access}>{resource.actions}</span>
          <ChevronRight size={14} aria-hidden />
        </Link>;
      })}
    </div>);
  return <div className={s.workspace}>
      <section>
        <h2>Files</h2>
        <details className={s.roster} onToggle={event => toggle(event.currentTarget.open)}>
          <summary><FileText size={16} aria-hidden />TEAM.md <span>Generated · Read only</span><ChevronRight size={14} aria-hidden /></summary>
          {open && <Roster name={name} members={members} />}
        </details>
        {links(files)}
      </section>
      {!!tables.length && <section><h2>Tables</h2>{links(tables)}</section>}
    </div>;
}

export function Teams({ agents, selected }: { agents: Definition[]; selected?: string }) {
  const names = teamNames(agents);
  const current = selected ?? (names.length === 1 ? names[0] : undefined);
  const standalone = agents.filter(a => !a.groups?.length);
  const members = agents.filter(a => current && a.groups?.includes(current));
  if (selected && !members.length) return <p role="status">Team unavailable.</p>;
  return <section className={s.page}>
    <h1>{current ?? (names.length ? "Teams" : "Agents")}</h1>
    {current ? <>
      <h2>Members</h2>
      <Members agents={members} />
      <Workspace key={current} name={current} members={members} />
    </> : !!names.length && <ul>{names.map(name => <li key={name}>
      <Link href={teamHref(name)} className={s.row} prefetch={false}>
        <Users size={17} aria-hidden />
        <span className={s.grow}><strong>{name}</strong>
          <span>{agents.filter(a => a.groups?.includes(name)).map(a => a.name).join(" · ")}</span></span>
        <ChevronRight size={15} aria-hidden />
      </Link>
    </li>)}</ul>}
    {!selected && standalone.length > 0 && <>
      {!!names.length && <h2>Standalone agents</h2>}
      <Members agents={standalone} />
    </>}
    {!agents.length && <p>No agents available.</p>}
  </section>;
}
