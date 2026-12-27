"use client";

import type { Definition } from "@melon/agent-contract";
import { ChevronRight, Folder, MessagesSquare, Table2, Users } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useContext, useEffect, useState } from "react";
import { agentLabels, canChat } from "../../lib/directory";
import { teamLink, teamNames, teamTab, teamTabs } from "../../lib/teams";
import type { AgentView } from "../../views";
import { Definitions } from "../agents/definition-detail";
import { useChatRead } from "../chat/chat-queries";
import { TeamChats } from "../chat/team-chats";
import { Launch } from "../launch";
import { MobilePicker, Pin, TeamControls, TeamList } from "../navigation/team-controls";
import { Button } from "../ui/button";
import { TeamData } from "./team-data";
import s from "./teams.module.css";

const sections = {
  members: [Users, "Members"], files: [Folder, "Files"],
  tables: [Table2, "Tables"], chats: [MessagesSquare, "Chats"],
} as const;

function Member({ team, members, agents }: { team: string; members: Definition[]; agents: Definition[] }) {
  const params = useSearchParams();
  const id = params?.get("agent") ?? members[0]?.id;
  const role = params?.get("role");
  const lead = members.find(d => d.id === id);
  const specialist = lead?.roles?.find(r => r.id === role && r.kind === "delegate");
  const { data, isPending, refetch } = useChatRead<Definition[]>(["definition", id],
    "catalog?agent=" + encodeURIComponent(id ?? ""), { enabled: !!lead, staleTime: 0 });
  const profile = data?.find(d => d.id === id);
  const labels = agentLabels(members);
  const [branches, setBranches] = useState<Record<string,boolean>>({});
  useEffect(() => {
    if (id) setBranches(prev => ({ ...prev, [id]: true }));
  }, [id, role]);
  const roles = members.flatMap(agent => agent.roles?.filter(r => r.kind === "delegate") ?? []);
  const list = <TeamList label="Members" current={specialist ? specialist.name + " · " + lead?.name : lead?.name}>
    {members.map(agent => {
      const current = agent.id === id;
      const children = agent.roles?.filter(r => r.kind === "delegate") ?? [];
      const open = branches[agent.id] ?? current;
      const name = labels.get(agent.id) ?? agent.name;
      const href = teamLink(team, "members", { agent: agent.id });
      return <div key={agent.id} className={s.branch}>
        <div className={s.lead}>
          <Link href={href} prefetch={false} aria-current={current && !specialist ? "page" : undefined}>
            <span className={s.avatar} aria-hidden>{name.split(/\s+/).slice(0,2).map(x => x[0]).join("")}</span>{name}
          </Link>
          {current && !specialist && <Pin kind="agent" label={name} href={href}/>}
          {!!children.length && <button className={s.toggle} aria-label={"Specialists of " + name} aria-expanded={open}
            onClick={() => setBranches(prev => ({...prev, [agent.id]: !open}))}><ChevronRight size={15}/></button>}
        </div>
        {open && children.length > 0 && <div className={s.children}>
          {children.map(child => {
            const active = current && role === child.id;
            const target = teamLink(team, "members", { agent: agent.id, role: child.id });
            return <div key={child.id}>
              <Link href={target} prefetch={false} aria-current={active ? "page" : undefined}
                aria-label={roles.some(r => r !== child && r.name === child.name) ? child.name + " · " + name : undefined}>
                {child.name}
              </Link>
              {active && <Pin href={target} kind="agent" label={child.name + " · " + name}/>}
            </div>;
          })}
        </div>}
      </div>;
    })}
  </TeamList>;
  return <>{list}
    {!lead || (role && !lead.roles?.some(r => r.id === role)) ? <p role="status">Member unavailable. Choose another member.</p>
    : !profile ? isPending ? <p role="status">Loading member…</p> :
      <p role="alert">Couldn’t load member. <Button onClick={() => void refetch()}>Try again</Button></p>
    : <Definitions selected={profile.id} team={team} defs={agents.map(a => a.id === profile.id ? profile : a)}
        action={canChat(profile) ? <Button variant="primary" asChild><Link href={teamLink(team,"chats",{agent: profile.id})}>New chat</Link></Button>
          : profile.channelOnly ? <Button asChild><Link href={teamLink(team,"chats",{agent: profile.id})}>View chats</Link></Button>
          : <Launch defs={[profile]}/>} />}
  </>;
}

export function Teams({ agents, selected, title, views }: {
  agents: Definition[]; selected?: string; title: string; views?: ReadonlyMap<string,AgentView>;
}) {
  const team = selected ?? teamNames(agents)[0];
  const members = agents.filter(a => a.groups?.includes(team));
  const params = useSearchParams();
  const tab = teamTab(params?.get("tab"));
  const nav = useContext(TeamControls);
  const [mount, attach] = useState<HTMLSpanElement | null>(null);
  const [SelectedIcon] = sections[tab];
  if (!members.length) return <p role="status">{selected ? "Team unavailable." : "No teams available."} <Link href="/agents">Browse agents</Link></p>;
  return <section className={s.space} aria-label={team} onKeyDown={event => {
      // The active mobile button is portalled from the panel, so handle its
      // arrow keys at the common React ancestor of the panel and tab links.
      const bar = (event.target as Element).closest("nav");
      if (!bar?.classList.contains(s.tabs)) return;
      const links = Array.from(bar.querySelectorAll<HTMLElement>("a,button")).filter(el => el.offsetWidth);
      const i = links.indexOf((event.target as Element).closest<HTMLElement>("a,button")!);
      const next = event.key === "ArrowRight" ? (i + 1) % links.length : event.key === "ArrowLeft" ?
        (i + links.length - 1) % links.length : event.key === "Home" ? 0 : event.key === "End" ? links.length - 1 : -1;
      if (next >= 0) { event.preventDefault(); links[next].focus(); }
    }}>
    <nav className={s.tabs} aria-label={team + " workspace"}>
      {teamTabs.map(key => {
        const [Icon, label] = sections[key];
        const current = tab === key;
        return <span key={key} className={s.tab} ref={current ? attach : undefined}>
          <Link href={current ? teamLink(team, key, Object.fromEntries(params ?? [])) : nav?.resume(team, key) ?? teamLink(team, key)}
            prefetch={false} aria-current={current ? "page" : undefined}
            onClick={e => { if (current && !e.metaKey && !e.ctrlKey) e.preventDefault(); }}>
            <Icon size={16} aria-hidden/>{label}
          </Link>
        </span>;
      })}
    </nav>
    <MobilePicker.Provider value={{mount, icon:<SelectedIcon size={16} aria-hidden/>}}>
    <div key={team + "/" + tab} className={s.panel}>
      {tab === "members" ? <Member team={team} members={members} agents={agents}/> :
        tab === "chats" ? <TeamChats team={team} members={members} title={title} views={views}/> :
          <TeamData team={team} members={members} tab={tab}/>}
    </div>
    </MobilePicker.Provider>
  </section>;
}
