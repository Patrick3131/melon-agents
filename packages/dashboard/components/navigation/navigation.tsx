import * as Dialog from "@radix-ui/react-dialog";
import { CalendarClock, ChevronDown, FileText, Table2, Menu, Moon, Search, Sun, Undo2, X, Pin, Bot, CornerDownRight,
  PinOff, PanelLeft, Users, Folder, MessagesSquare, LockKeyhole, CircleAlert } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Definition } from "@melon/agent-contract";
import { agentLabels, directory, pinnedDestination } from "../../lib/directory";
import { teamLink, scopedPath, teamNames } from "../../lib/teams";
import { offersSchedules } from "../../lib/schedules";
import { recentChats, chatTitle, recentTime } from "../../lib/chat-navigation";
import { useActivityPage } from "../runs/use-activity-page";
import { selectedRole } from "../agents/agent-roles";
import { useDetailHash } from "../agents/use-detail-hash";
import { TeamConnections } from "./team-connections";
import { TeamControls } from "./team-controls";
import { draftChange, returnDraft } from "../../lib/draft-return";
import { Finder, type FinderMode } from "./finder";
import s from "./navigation.module.css";

export type { FinderMode };
function readList(storage: Storage, key: string): string[] {
  try {
    const value = JSON.parse(storage.getItem(key) ?? "[]");
    if (Array.isArray(value)) return value.filter(entry => typeof entry === "string");
  } catch { /* Ignore obsolete preferences. */ }
  return [];
}

function Theme() {
  const [dark, setDark] = useState(false);
  useEffect(() => {
    const saved = localStorage.getItem("melon-theme");
    const enabled = saved ? saved === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
    setDark(enabled);
    document.documentElement.dataset.theme = enabled ? "dark" : "light";
  }, []);
  return <button className={s.icon} aria-label={dark ? "Use light theme" : "Use dark theme"} onClick={() => {
    const theme = dark ? "light" : "dark";
    setDark(!dark);
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("melon-theme", theme);
  }}>{dark ? <Sun size={16}/> : <Moon size={16}/>}</button>;
}

function initials(name: string) {
  return name.trim().split(/\s+/).slice(0,2).map(p=>p[0]).join("").toUpperCase();
}

function Recent({ members, team, agent, selected, close }: {
  members: Definition[]; team: string; agent?: string; selected?: string; close: () => void;
}) {
  const { rows, page } = useActivityPage(members.map(a => a.id),
    { type:"chats", team, agent:agent ?? "", status:"", q:"" });
  const labels = agentLabels(members);
  const chats = recentChats(rows, new Set(labels.keys()));
  return <section className={s.recents} aria-label="Recent chats">
    <h2>Recent chats</h2>
    {chats.map(row => {
      const subject = chatTitle(row.subject) || "Untitled chat";
      const label = labels.get(row.agentId)!;
      const duplicate = chats.some(c => c !== row && c.subject === row.subject);
      const stamp = new Date(row.createdAt);
      const full = subject + " · " + label + " · " + stamp.toLocaleString() + (row.readOnly ? " · Read only" : "");
      return <Link key={row.conversationId} className={s.recent} title={full} aria-label={full} onNavigate={close}
        href={teamLink(team,"chats",{chat:row.conversationId})} prefetch={false}
        aria-current={selected===row.conversationId ? "page" : undefined}>
        <span className={s.avatar} aria-hidden>{initials(label)}</span>
        <span className={s.subject}>{subject}</span>
        {row.readOnly && <LockKeyhole className={s.readOnly} size={13} aria-hidden />}
        {row.status==="failed" ? <CircleAlert aria-label="Failed" size={14}/> :
          <time dateTime={row.createdAt}>{duplicate ? stamp.toLocaleTimeString([], { hour12:false }) : recentTime(row.createdAt,Date.now())}</time>}
      </Link>;
    })}
    {!chats.length && <span className={s.empty}>{page.isPending ? "Loading…" : page.isError ? "Chats unavailable" : "No chats yet"}</span>}
  </section>;
}

function Scope({ name, members, solo, active, selected, section, workspace, close, expanded, toggle, opened, toggleRole, hash }: {
  opened: Set<string>; toggleRole: (agent: string) => void; hash: string;
  name: string; members: Definition[]; solo?: Definition; active: boolean; selected?: string;
  section: string; workspace?: string; close: () => void; expanded: boolean; toggle: () => void;
}) {
  const [all, showAll] = useState(false);
  const team = solo ? "" : name;
  const owner = { agent:solo?.id };
  const labels = agentLabels(members);
  const short = members.length > 8 && !all;
  const visible = short ? members.filter((a,i)=>i<5 || (active && a.id===selected)) : members;
  const current = (agent: Definition) => active && section === "agents" && selected === agent.id;
  const profile = (agent: Definition) => <Link className={s.person} prefetch={false}
    href={teamLink(team,"members",{agent:agent.id})} onNavigate={close}
    aria-current={current(agent) && selectedRole(agent, hash)?.kind !== "delegate" ? "page" : undefined}>
    <span className={s.avatar} aria-hidden>{initials(agent.name)}</span><span>{labels.get(agent.id)}</span>
  </Link>;
  function specialistLinks(agent: Definition) {
    return <div className={s.specialists} role="group" aria-label={"Specialists via " + agent.name}>
      {agent.roles?.filter(role => role.kind === "delegate").map(role => <Link key={role.id}
        href={teamLink(team, "members", { agent: agent.id, role: role.id })} prefetch={false} onNavigate={close}
        aria-current={current(agent) && selectedRole(agent, hash) === role ? "page" : undefined}
        aria-label={role.name + " via " + agent.name}>
        <CornerDownRight size={13} aria-hidden />{role.name}
      </Link>)}
    </div>;
  }
  function member(agent: Definition) {
    const specialists = agent.roles?.filter(role => role.kind === "delegate");
    const open = opened.has(agent.id);
    return <div key={agent.id}>
      <div className={s.branchTitle}>
        {profile(agent)}
        {!!specialists?.length && <button className={s.scope} aria-expanded={open}
          aria-label={agent.name + " specialists"} onClick={() => toggleRole(agent.id)}>
          <ChevronDown size={15} aria-hidden />
        </button>}
      </div>
      {open && !!specialists?.length && specialistLinks(agent)}
    </div>;
  }
  return <section aria-label={name} className={s.branch} data-active={active || undefined}>
    <div className={s.branchTitle}>
      {solo && profile(solo)}
      <button className={s.scope} aria-expanded={expanded} aria-label={name} onClick={toggle}>
        {!solo && <><Users size={16} aria-hidden /><span>{name}</span></>}
        <ChevronDown size={15} aria-hidden />
      </button>
    </div>
    {expanded && <div className={s.children}>
      {([
        ["activity", "Chats & runs", MessagesSquare, scopedPath("/activity",team,owner)],
        ["workspace", "Files & tables", Folder, workspace ?? scopedPath("/workspace",team,owner)],
        ["schedules", "Schedules", CalendarClock, scopedPath("/schedules",team,owner)],
      ] as const).map(([key,label,Icon,href])=>{
        if (solo && (key==="workspace" && !solo.resources?.length ||
          key==="schedules" && !offersSchedules(solo))) return null;
        return <Link key={key} href={href} className={s.primary} prefetch={false} onNavigate={close}
          aria-current={active && (section==="runs" ? "activity" : section)===key ? "page" : undefined}>
          <Icon size={16} aria-hidden/>{label}
        </Link>;
      })}
      {solo && solo.roles?.some(role => role.kind === "delegate") && specialistLinks(solo)}
      {!solo && <TeamConnections team={team} members={members} close={close} />}
      {!solo && <section className={s.roster} aria-label="Members">
        <h2>Members</h2>
        {visible.map(member)}
        {members.length>8 && <button className={s.all} onClick={()=>showAll(!all)} aria-expanded={all}>
          {all ? "Show fewer" : "Show all " + members.length + " members"}</button>}
      </section>}
      <Recent members={members} team={team} agent={solo?.id} selected={active && section==="s" ? selected : undefined} close={close}/>
    </div>}
  </section>;
}

export function Navigation({ agents, title, section, selected, solo, team, mode, find, children }: {
  agents: Definition[]; title: string; section: string; selected?: string; solo?: Definition; team: string;
  mode?: FinderMode; find: (mode?: FinderMode) => void; children: ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const hash = useDetailHash(true);
  const [drawer, show] = useState(false);
  const [collapsed, collapse] = useState(() => {
    try { return sessionStorage.getItem("melon:sidebar-hidden") === "1"; }
    catch { return false; }
  });
  const [pins, setPins] = useState<string[]>([]);
  const [draft, setDraft] = useState<ReturnType<typeof returnDraft>>();
  const opener = useRef<HTMLElement | null>(null);
  const menu = useRef<HTMLButtonElement>(null);
  const items = useMemo(() => directory(agents), [agents]);
  const teams = teamNames(agents);
  const independent = agents.filter(a=>!a.groups?.length);
  const scope = team ? "team:"+team : solo && "agent:"+solo.id;
  const [expanded, expand] = useState(() => {
    try {
      if (sessionStorage.getItem("melon:sidebar-sections") !== null)
        return new Set(readList(sessionStorage, "melon:sidebar-sections"));
    } catch { /* Storage may be disabled. */ }
    return new Set(scope ? [scope] : teams.length ? ["team:"+teams[0]] : []);
  });
  useEffect(() => {
    try {
      sessionStorage.setItem("melon:sidebar-hidden", collapsed ? "1" : "0");
      sessionStorage.setItem("melon:sidebar-sections", JSON.stringify([...expanded]));
    } catch { /* Navigation still works in memory. */ }
  }, [expanded, collapsed]);
  const selectedMember = scope && section === "agents" && hash ? agents.find(agent => agent.id === selected) : undefined;
  const child = selectedMember && selectedRole(selectedMember, hash)?.kind === "delegate"
    ? JSON.stringify([scope, selected]) : undefined;
  useEffect(() => {
    if (!scope) return;
    expand(open => {
      if (open.has(scope) && (!child || open.has(child))) return open;
      const next = new Set(open).add(scope);
      if (child) next.add(child);
      return next;
    });
  }, [scope, section, selected, child, hash]);
  const [locations] = useState(() => new Map<string,string>());
  useEffect(() => {
    if (section === "workspace" && scope) locations.set(scope, pathname + window.location.search);
  }, [locations, section, scope, pathname, params]);
  const allowed = pins.flatMap(href => pinnedDestination(href, agents, items) ?? [])
    .filter(p=>{
      if (!scope) return true;
      const url = new URL(p.href,"https://local.invalid");
      return team ? url.searchParams.get("team") === team :
        (p.kind==="agent" ? p.agentId : url.searchParams.get("agent")) === solo?.id;
    });
  const recipient = agents.find(agent => agent.id === draft?.agent);
  const destination = draft && new URL(draft.href, "https://local.invalid");
  const showDraft = draft && recipient && destination && destination.origin === "https://local.invalid" &&
    (destination.pathname !== pathname || destination.search.slice(1) !== params?.toString());
  function toggle(href: string) {
    const next = pins.includes(href) ? pins.filter(p => p !== href) : [...pins, href];
    setPins(next);
    try { localStorage.setItem("melon:workspace-pins", JSON.stringify(next)); } catch { /* Tab only. */ }
  }
  useEffect(() => {
    setPins(readList(localStorage, "melon:workspace-pins"));
    const refresh = () => setDraft(returnDraft());
    refresh();
    window.addEventListener(draftChange, refresh);
    return () => window.removeEventListener(draftChange, refresh);
  }, []);
  useEffect(() => {
    function open(event: KeyboardEvent) {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "k") return;
      event.preventDefault();
      if (!mode) {
        opener.current = drawer ? menu.current : document.activeElement as HTMLElement;
        show(false);
        find("browse");
      }
    }
    window.addEventListener("keydown", open);
    return () => window.removeEventListener("keydown", open);
  }, [find, mode, drawer]);
  useEffect(() => {
    if (!section) router.replace("/activity");
  }, [section, router]);
  const close = () => show(false);
  function browse(element: HTMLElement, target: FinderMode = "browse") {
    opener.current = drawer ? menu.current : element;
    close();
    find(target);
  }
  function toggleSection(key: string) {
    expand(open => {
      const next = new Set(open);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  }
  function branch(key: string, name: string, members: Definition[], agent?: Definition) {
    const active = scope===key;
    return <Scope key={key} name={name} members={members} active={active} solo={agent}
      selected={selected} section={section} close={close} expanded={expanded.has(key)}
      workspace={active && section==="workspace" ? pathname+"?"+params : locations.get(key)}
      hash={hash} opened={new Set(members.filter(member => expanded.has(JSON.stringify([key, member.id]))).map(member => member.id))}
      toggleRole={id => toggleSection(JSON.stringify([key, id]))} toggle={() => toggleSection(key)} />;
  }
  const nav = (mobile: boolean) => <nav className={s.nav} aria-label="Dashboard">
    <div className={s.global}>
      <Link href="/activity" prefetch={false} onNavigate={close} className={s.primary}
        aria-current={!scope && (section==="activity" || section==="runs") ? "page" : undefined}>
        <MessagesSquare size={16} aria-hidden/>All chats &amp; runs
      </Link>
      <button className={s.primary} onClick={e=>browse(e.currentTarget,"agents")}>
        <Bot size={16} aria-hidden/>All agents
      </button>
      {mobile && <Dialog.Close className={s.closeNav} aria-label="Close menu"><X size={17}/></Dialog.Close>}
    </div>
    {showDraft && <Link href={draft.href} title={"Return to draft · " + recipient.name} prefetch={false}
      onNavigate={close} className={s.draft}><Undo2 size={15}/><span>Return to draft · {recipient.name}</span></Link>}
    {!!teams.length && <section aria-label="Teams">
      <h2>Teams</h2>
      {teams.map(name=>branch("team:"+name,name,agents.filter(a=>a.groups?.includes(name))))}
    </section>}
    {!!independent.length && <section className={s.independent} aria-label="Independent agents">
      <h2>Independent agents</h2>
      {independent.map(agent=>branch("agent:"+agent.id,agent.name,[agent],agent))}
    </section>}
    {allowed.length > 0 && <details className={s.group} open>
      <summary><Pin size={14}/>Pinned<ChevronDown size={14}/></summary>
      {(["agent", "file", "table"] as const).map(kind => {
        const group = allowed.filter(d => d.kind === kind);
        const Icon = kind === "agent" ? Bot : kind === "table" ? Table2 : FileText;
        return !!group.length && <div key={kind} aria-label={"Pinned " + kind + "s"} role="group">
          {group.map(({ name, href, groups }) => {
            const duplicate = group.some(item => item.href !== href && item.name === name);
            const label = duplicate ? name + " · " + groups.join(", ") : name;
            return <div key={href} className={s.row}>
              <Link href={href} title={label} prefetch={false} onNavigate={close}>
                <Icon size={15} aria-hidden/><span>{label}</span>
              </Link>
              <button type="button" className={s.icon} aria-label={"Unpin " + label} title={"Unpin " + label}
                onClick={() => toggle(href)}><PinOff size={14}/></button>
            </div>;
          })}
        </div>;
      })}
    </details>}
  </nav>;
  return <TeamControls.Provider value={{pins,toggle}}><div className={s.shell} data-collapsed={collapsed || undefined}>
    <header className={s.top}>
      <button className={s.collapse} aria-label={collapsed?"Show sidebar":"Hide sidebar"} aria-expanded={!collapsed}
        onClick={()=>collapse(!collapsed)}><PanelLeft size={17}/></button>
      <Dialog.Root open={drawer} onOpenChange={show}>
        <Dialog.Trigger ref={menu} className={s.menu} aria-label="Open menu"><Menu size={19}/></Dialog.Trigger>
        <Dialog.Portal>
          <Dialog.Overlay className={s.overlay}/>
          <Dialog.Content className={s.drawer} aria-describedby={undefined}>
            <Dialog.Title className={s.sr}>Dashboard menu</Dialog.Title>{nav(true)}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
      <div className={s.brand}>
        <svg width="26" height="26" viewBox="0 0 64 64" fill="currentColor" aria-hidden>
          <path d="M8 54V13C8 8.029 12.029 4 17 4H51C55.141 4 58.694 6.489 60.26 10.052L32 38 17 23V50L8 58.5V54ZM20 60L60 20V51C60 55.971 55.971 60 51 60H20Z" />
        </svg>
        <strong>{title}</strong>
      </div>
      <button className={s.find} onClick={event => browse(event.currentTarget)} aria-keyshortcuts="Meta+k Control+k" aria-label="Search">
        <Search size={16} aria-hidden/><span>Search agents, chats, files…</span><kbd>⌘ K</kbd>
      </button>
      <span className={s.contextName}>{team || solo?.name || "All agents"}</span><Theme/>
    </header>
    <aside className={s.desktop}>{nav(false)}</aside>
    <main className={s.content}>{children}</main>
    {mode && <Finder mode={mode} items={items} agents={agents} activeTeam={team} opener={opener} close={() => find(undefined)}/>}
  </div></TeamControls.Provider>;
}
