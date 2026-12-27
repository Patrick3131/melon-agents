"use client";

import type { Definition, WorkspaceResource } from "@melon/agent-contract";
import { useQueries } from "@tanstack/react-query";
import { ChevronRight, Download, FileText, Folder, Table2, Users } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import type { ReactNode } from "react";
import { api } from "../../lib/api";
import { selectedResource } from "../../lib/collections";
import { teamLink, teamMarkdown, teamResources } from "../../lib/teams";
import { ChatResults } from "../chat/chat-results";
import { Markdown } from "../markdown";
import { Pin, TeamList } from "../navigation/team-controls";
import { Documents } from "./documents";
import s from "./team-data.module.css";

type Team = { team: string; members: Definition[] };

function Roster({ team, members }: Team) {
  // The full roster is generated only when explicitly opened.
  const profiles = useQueries({ queries: members.map(member => ({
    queryKey: ["definition", member.id],
    queryFn: ({ signal }: { signal: AbortSignal }) => api<Definition[]>("catalog?agent=" + encodeURIComponent(member.id), { signal }),
    staleTime: 0,
  })) });
  if (profiles.some(p => p.isError)) return <p role="alert">Team details are unavailable. Reopen to retry.</p>;
  if (profiles.some(p => p.isFetching)) return <p role="status">Reading team details…</p>;
  const authorized = profiles.flatMap((p, i) => p.data?.filter(d => d.id === members[i].id) ?? []);
  const text = teamMarkdown(team, authorized);
  return <>
    <header className={s.title}>
      <FileText size={17} aria-hidden />
      <h2>TEAM.md</h2>
      <Pin href={teamLink(team, "files", { file: "TEAM.md" })} label="TEAM.md" kind="file" />
      <span>Generated · Read only</span>
      <a download="TEAM.md" href={"data:text/markdown;charset=utf-8," + encodeURIComponent(text)}>
        <Download size={15} aria-hidden /> Download
      </a>
    </header>
    <div className={s.roster}><Markdown text={text} /></div>
  </>;
}

const label = (r: WorkspaceResource) => r.label ?? r.name;

export function TeamData({ team, members, tab }: Team & { tab: "files" | "tables" }) {
  const params = useSearchParams();
  const files = tab === "files";
  const agent = params?.get("agent") ?? null;
  const view = params?.get("view") ?? null;
  const file = params?.get("file") ?? undefined;
  const resources = teamResources(members).filter(v => !!v.resource.folder === files);
  const roster = files && agent === null && view === null && file === "TEAM.md";
  const active = roster ? undefined : selectedResource(members, files, agent, view);
  const name = roster ? "TEAM.md" : active && label(active.resource);
  const link = (entry: typeof resources[number], file?: string, create?: boolean) =>
    teamLink(team, tab, { agent: entry.agent, view: entry.resource.id, file, new: create ? "1" : undefined });

  function list(branch?: ReactNode, path?: string) {
    return <TeamList label={files ? "Files" : "Tables"} current={path?.split("/").pop() || name}>
      {files && <Link prefetch={false} href={teamLink(team, tab, { file: "TEAM.md" })} aria-current={roster ? "page" : undefined}>
        <FileText size={15} aria-hidden /> TEAM.md
      </Link>}
      {resources.map(entry => {
        const { resource } = entry;
        const selected = entry.agent === active?.agent && resource.id === active.resource.id;
        const duplicate = resources.some(other => other !== entry && label(other.resource) === label(resource));
        return <div key={link(entry)}>
          <Link prefetch={false} href={link(entry)} aria-current={selected && !path ? "page" : undefined}>
            {files ? <><ChevronRight size={13} aria-hidden className={selected ? s.open : undefined} />
              <Folder size={15} aria-hidden /></> : <Table2 size={15} aria-hidden />}
            <span>{label(resource)}{duplicate && <small> · {members.find(m => m.id === entry.agent)?.name}</small>}</span>
          </Link>
          {selected && branch}
        </div>;
      })}
    </TeamList>;
  }

  if (roster) return <section className={s.page}>{list()}<Roster team={team} members={members} /></section>;
  if (!active) return <section className={s.page}>{list()}<p role="status">
    {agent !== null || view !== null ? "Resource unavailable. Choose another item." :
      files ? "No folders are shared here. Open TEAM.md for the team roster." : "No tables are shared with this team."}
  </p></section>;

  const { resource } = active;
  const href = link(active);
  return <section className={s.page} aria-label={label(resource)}>
    {!files && list()}
    <header>
      <div className={s.title}>
        {files ? <Folder size={17} aria-hidden /> : <Table2 size={17} aria-hidden />}
        <h2>{label(resource)}</h2>
        {!files && <Pin href={href} label={label(resource)} kind="table" />}
      </div>
      <div className={s.access}>
        <Users size={14} aria-hidden />
        <span>{resource.audience} · {resource.actions}</span>
      </div>
    </header>
    {resource.folder ?
      <div className={s.files} data-workspace="">
        <Documents agent={active.agent} folder={resource.folder} team={{
          file, creating: params?.get("new") === "1" && file === undefined,
          href: (path, create) => link(active, path, create), list,
        }} />
      </div> :
      <ChatResults key={href} agent={active.agent} resource={resource} href={href} team={{ name: team, members }}
        target={params?.get("record") ?? undefined} draft={params?.get("draft") ?? undefined} />}
  </section>;
}
