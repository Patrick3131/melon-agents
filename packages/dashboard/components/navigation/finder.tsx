import * as Dialog from "@radix-ui/react-dialog";
import { useInfiniteQuery } from "@tanstack/react-query";
import type { Definition } from "@melon/agent-contract";
import { BookOpen, Bot, ChevronRight, FileText, Folder, MessagesSquare, Search, Table2, Users, Workflow, X, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useRef, useState, type RefObject } from "react";
import { agentLabels, canChat, destinationLink, destinationTeam, directory, directoryMembers, findDestinations, type Destination, type PinKind } from "../../lib/directory";
import { api } from "../../lib/api";
import { chatTitle, recentChats } from "../../lib/chat-navigation";
import { scopedPath, teamLink, teamNames } from "../../lib/teams";
import { useActivityPage } from "../runs/use-activity-page";
import { Pin } from "./team-controls";
import s from "./navigation.module.css";

export type FinderMode = "browse" | "chat" | "agents";
type Hit = { title: string; detail: string; href: string; icon: LucideIcon; description?: string; chat?: string; pin?: PinKind; related?: string[]; score?: number };

function suggestions(items: Destination[], query: string, team: string, mode: FinderMode): Hit[] {
  const labels = agentLabels(items.flatMap(item => item.agent ? [item.agent] : []));
  return findDestinations(items, query, mode).map(match => {
    const { item, hint, related } = match;
    const { agent, name, groups } = item;
    const role = agent?.roles?.find(r => r.id === hint?.role && r.kind === "delegate");
    const skill = hint?.skill?.replace(/[-_]/g," ");
    const label = (agent && labels.get(agent.id)) || name;
    const owner = destinationTeam(match, team);
    const scope = groups.length > 1 ? "Opens in " + owner : label === name ? owner || "Independent" : "";
    const subject = skill ?? role?.name ?? label;
    const kind = item.kind === "team" ? "Team" : item.kind === "file" ? "Folder" : item.kind === "table" ? "Table" :
      skill ? "Skill" : role ? "Specialist" : agent?.kind === "workflow" ? "Workflow" : agent?.channelOnly && !canChat(agent) ? "External agent" : "Agent";
    const choosing = mode !== "browse" && agent;
    const detail = mode === "chat" ? [scope, role && "Involve " + role.name, skill].filter(Boolean).join(" · ") :
      choosing && !role && !skill && kind === "Agent" ? scope :
      [kind, item.kind !== "team" && scope, role && skill && role.name, (skill || role) && label].filter(Boolean).join(" · ");
    const icon = skill ? BookOpen : item.kind === "team" ? Users : item.kind === "table" ? Table2 : !agent ? Folder :
      agent.kind === "workflow" ? Workflow : Bot;
    const chat = agent && canChat(agent) ? destinationLink(match,team,true) : undefined;
    return {
      icon, title: mode === "chat" ? label : subject, detail, related, score: match.score,
      href: mode === "chat" && chat ? chat : destinationLink(match,team),
      description: agent && (choosing || related) && !skill ? role?.description || agent.description : undefined,
      chat: mode !== "chat" ? chat : undefined,
      pin: mode === "browse" && item.kind !== "team" && !skill ? item.kind : undefined,
    };
  });
}

// Search existing authorized readers only while the dialog is open. Do not copy
// transcripts or files into a separate client index.
function useWorkSearch(members: Definition[], team: string, input: string, records:boolean) {
  const [delayed, setDelayed] = useState("");
  useEffect(() => {
    const t = setTimeout(()=>setDelayed(input),180);
    return ()=>clearTimeout(t);
  },[input]);
  const enabled = delayed.length >= 2 && input === delayed;
  const { rows, page } = useActivityPage(members.map(a => a.id),
    {type:"chats",team,agent:"",q:delayed,status:""},enabled && !records);
  type SearchPage = {
    files: { agent: string; view: string; path: string; label: string }[];
    next?: number;
    unavailable: string[];
  };
  const listings = useInfiniteQuery({
    queryKey: ["search-files", members.map(m => m.id), team, delayed],
    enabled: enabled && !records && !!members.length,
    initialPageParam: 0,
    queryFn: ({ signal, pageParam }) => api<SearchPage>(
      "workspaces/" + encodeURIComponent(members[0].id) + "?" +
      new URLSearchParams({ team, search: delayed, offset: String(pageParam) }), { signal, redirect: "error" }),
    getNextPageParam: last => last.next,
    retry: false, gcTime: 0,
  });
  type Tables = {
    tables: { agent:string; database:string; label:string; table?:string; title?:string; field?:string }[];
    next?:string; unavailable:string[];
  };
  const reader = members.find(m=>m.databaseScope);
  const schemas = useInfiniteQuery({
    queryKey:["search-tables",members.map(m=>m.id),team,delayed,records],
    enabled:enabled && !!reader,
    initialPageParam:"0:0",
    queryFn:({signal,pageParam})=>api<Tables>("workspaces/"+encodeURIComponent(reader!.id)+"?"+
      new URLSearchParams({team,search:delayed,tables:"1",cursor:pageParam,...(records && {rows:"1"})}),{signal,redirect:"error"}),
    getNextPageParam:last=>last.next,
    retry:false,gcTime:0,refetchOnWindowFocus:false,
  });
  const labels = agentLabels(members);
  const owner = (id: string) => team || members.find(a => a.id === id)?.groups?.[0] || "";
  const chats: Hit[] = !enabled ? [] : recentChats(rows,new Set(labels.keys())).map(row=>({
    href:teamLink(owner(row.agentId),"chats",{chat:row.conversationId}),title:chatTitle(row.subject)||"Untitled chat",
    detail:["Chat",labels.get(row.agentId),row.source,row.readOnly&&"Read only"].filter(Boolean).join(" · "),icon:MessagesSquare,
  }));
  if (enabled && (page.hasNextPage || rows.length>chats.length)) chats.push({
    title:"See all matching chats",detail:delayed,icon:MessagesSquare,href:scopedPath("/activity",team,{type:"chats",q:delayed}),
  });
  const pages = enabled ? listings.data?.pages ?? [] : [];
  const files: Hit[] = pages.flatMap(list => list.files.map(({ agent, view, label, path }) => ({
    icon: FileText, title: path, detail: "File · " + label,
    href: teamLink(owner(agent), "files", { agent, view, file: path }), pin: "file" as const,
  })));
  const schemaPages = enabled && reader ? schemas.data?.pages ?? [] : [];
  const tables:Hit[] = schemaPages.flatMap(list=>list.tables.map(({agent,database,label,table,title,field})=>({
    icon:Table2, title:title ?? label.split("/").at(-1)!,
    detail:[records ? "Matching rows" : field ? "Field · "+field : table ? "Table" : "Database", label, !team && owner(agent)].filter(Boolean).join(" · "),
    href:teamLink(owner(agent),"tables",{agent,view:"database",database,table,q:records ? delayed : undefined}),pin:records ? undefined : "table" as const,
  })));
  const unavailable = [...new Set([...pages,...schemaPages].flatMap(p => p.unavailable))];
  if (enabled && reader && schemas.isError) unavailable.push("Tables");
  if (enabled && !records && listings.isError) unavailable.push("Files");
  if (enabled && !records && page.isError) unavailable.unshift("Chats");
  return { hits:records ? tables : [...chats,...tables,...files],
    moreTables:enabled && reader && schemas.hasNextPage ? ()=>void schemas.fetchNextPage() : undefined,
    more: enabled && !records && listings.hasNextPage ? () => void listings.fetchNextPage() : undefined,
    loading:input.length>=2 && (!enabled||(!records && (page.isPending||listings.isFetching))||schemas.isFetching),
    unavailable:unavailable.join(", ") };
}

export function Finder({ mode, items, agents, activeTeam, close, opener }: {
  mode: FinderMode; items: Destination[]; agents: Definition[]; activeTeam: string;
  close: () => void; opener: RefObject<HTMLElement | null>;
}) {
  const [query, search] = useState("");
  const [team, filter] = useState(mode === "agents" ? "" : activeTeam);
  const [selected, highlight] = useState<string>();
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const listId = useId();
  const teams = teamNames(agents);
  const members = directoryMembers(agents, team);
  const [records, showRecords] = useState(false);
  const work = useWorkSearch(members,team,mode==="browse" ? query.trim() : "",records);
  const catalog = team ? directory(members) : items;
  const results = records ? [] : suggestions(catalog,query,team,mode);
  const matches = results[0]?.related && (work.loading || work.hits.length) ? [] : results;
  if (!records && mode==="browse" && query.trim() && "team.md".includes(query.trim().toLowerCase())) {
    for (const name of team ? [team] : teams) matches.push({
      title:"TEAM.md", detail:"Generated file · " + name, icon:FileText,
      href:teamLink(name,"files",{file:"TEAM.md"}), pin:"file",
    });
  }
  // Keep the first keyboard result stable as the asynchronous matches arrive.
  matches.splice(Math.min(5,matches.length),0,...work.hits);
  const ambiguous = matches.length > 1 && (!!matches[0].related ||
    (mode === "chat" && matches[0].score === matches[1].score));
  const index = matches.findIndex(hit => hit.href === selected);
  const current = matches[index];
  const title = mode==="chat" ? "Choose an agent" : mode==="agents" ? "All agents" : "Search";
  function select(next: number) {
    highlight(matches[next].href);
    list.current?.children[next]?.scrollIntoView({block:"nearest"});
  }
  function reset(){
    showRecords(false);
    highlight(undefined);
    list.current?.scrollTo(0,0);
  }
  return <Dialog.Root open onOpenChange={open=>{if(!open)close();}}>
    <Dialog.Portal>
      <Dialog.Overlay className={s.overlay}/>
      <Dialog.Content className={s.finder} aria-describedby={undefined}
        onOpenAutoFocus={e=>{
          e.preventDefault();
          opener.current ??= document.activeElement as HTMLElement;
          input.current?.focus();
        }}
        onCloseAutoFocus={e=>{e.preventDefault();opener.current?.focus();opener.current=null;}}>
        <div className={s.heading}>
          <Dialog.Title>{title}</Dialog.Title>
          {teams.length>0&&<select value={team} aria-label="Search scope" onChange={event=>{
            filter(event.target.value);reset();input.current?.focus();
          }}>
            <option value="">All agents</option>
            {teams.map(group=><option key={group}>{group}</option>)}
          </select>}
          <Dialog.Close aria-label="Close search" className={s.icon}><X size={18}/></Dialog.Close>
        </div>
        <div className={s.search}>
          <Search size={16} aria-hidden />
          <input ref={input} type="search" value={query} aria-label="Search by name or task" aria-controls={listId}
            maxLength={250} placeholder={mode==="browse" ? "Agents, skills, chats, files and tables" : "Search by name or task"}
            onChange={event=>{search(event.target.value);reset();}}
            onKeyDown={event=>{
              if (!matches.length || event.nativeEvent.isComposing) return;
              if (event.key==="Enter") {
                event.preventDefault();
                if (!current && ambiguous) select(0);
                else list.current?.children[current ? index : 0]?.querySelector("a")?.click();
              }
              if (event.key!=="ArrowDown" && event.key!=="ArrowUp") return;
              event.preventDefault();
              const next=((index >= 0 ? index : (event.key==="ArrowDown"?-1:0))+(event.key==="ArrowDown"?1:-1)+matches.length)%matches.length;
              select(next);
            }}/>
          {mode==="browse" && query.trim().length>=2 && query.trim().length<=180 && members.some(m=>m.databaseScope) &&
            <button type="button" className={s.widen} onClick={()=>{
              reset();showRecords(!records);input.current?.focus();
            }}>{records ? "All results" : "Search rows"}</button>}
        </div>
        <span className={s.sr} role="status">{current ? [current.title,current.detail,current.related && "Related to "+current.related.join(", ")].filter(Boolean).join(" · ") : matches.length===1 ? "1 match" : matches.length+" matches"}</span>
        <ul id={listId} className={s.matches} data-chooser={mode!=="browse" || undefined} ref={list} aria-label="Matches">
          {matches.map(({ title,icon:Icon,detail,description,href,chat,pin,related },i)=>
            <li key={href} data-active={index===i}>
              <Link className={s.match} prefetch={false} href={href} onNavigate={close}>
                <Icon size={17} aria-hidden/>
                <span>
                  <strong>{title}</strong>
                  {detail && <small>{detail}</small>}
                  {related && <span className={s.related}>Suggested for “{related.join("”, “")}”</span>}
                  {description && <span className={s.purpose}>{description}</span>}
                </span>
                {mode==="chat" && <ChevronRight className={s.arrow} size={16} aria-hidden/>}
              </Link>
              {(chat || pin) && <div className={s.actions}>
                {chat && <Link className={mode === "agents" ? s.chatAction : s.link} href={chat} prefetch={false} onNavigate={close}
                  aria-label={"Chat · "+title+" · "+detail} title={"Chat · "+title}><MessagesSquare size={15} aria-hidden/>{mode==="agents" && "Chat"}</Link>}
                {pin&&<Pin href={href} label={title+" · "+detail} kind={pin}/>}
              </div>}
            </li>)}
          {work.loading ? <li className={s.empty}>{records ? "Searching rows…" : "Searching workspace…"}</li> :
            !matches.length && !work.moreTables && <li className={s.empty}>
              <span>{records ? "No matching rows" : query.trim() ? "No matches" : "No available agents"}{team ? " in " + team : ""}.{query.trim() && " Try a name or fewer words."}</span>
              {team && <button className={s.widen} onClick={()=>{filter("");reset();input.current?.focus();}}>Search all agents</button>}
            </li>}
          {work.moreTables && !work.loading && <li><button className={s.widen} onClick={work.moreTables}>Search more tables</button></li>}
          {work.more && !work.loading && <li><button className={s.widen} onClick={work.more}>More files</button></li>}
          {work.unavailable && <li className={s.empty}>Couldn’t search {work.unavailable}.</li>}
        </ul>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
