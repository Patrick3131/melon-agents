import { Shimmer } from "../ui/shimmer";
import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronRight, PanelLeftClose, PanelLeftOpen, Plus, Search, X, Menu, MessagesSquare, Monitor, LoaderCircle } from "lucide-react";
import type { Definition } from "@melon/agent-contract";
import { useChatRead } from "./chat-queries";
import { chatPath, chatTitle, recentTime } from "../../lib/chat-navigation";
import type { RunSummary } from "../../lib/history";
import { WorkspaceHeader } from "../workspace-header";
import s from "./chat-workspace.module.css";

type Location = { active?: Definition; id?: string; busy: boolean };

function AgentGroup({ agent, active, id, busy, query, rail, defaultOpen }: Location & {
  agent: Definition; query: string; rail: boolean; defaultOpen: boolean;
}) {
  const [expanded, expand] = useState(false);
  const [href, restore] = useState("/chat/" + agent.id);
  const current = active?.id === agent.id;
  const open = expanded || !!query;
  const load = open && !rail;
  const key = "melon:expanded:" + agent.id;
  useEffect(() => {
    const savedState = sessionStorage.getItem(key);
    expand(current || (savedState === null ? defaultOpen : savedState === "true"));
    const saved = chatPath(sessionStorage.getItem("melon:view:" + agent.id), [agent.id]);
    if (saved) restore(saved);
  }, [key, current, agent.id, defaultOpen]);
  const { data: rows, error, refetch } = useChatRead<RunSummary[]>(
    ["chats", agent.id], "conversations?agent=" + encodeURIComponent(agent.id),
    { enabled: load, refetchInterval: 30000 },
  );
  const initials = agent.name.trim().split(/\s+/).slice(0, 2).map(word => word[0]).join("");
  const nameMatch = agent.name.toLowerCase().includes(query);
  const matches = rows?.filter(row => row.agentId === agent.id && (nameMatch || [chatTitle(row.subject ?? ""), row.label, row.source ?? "Dashboard", row.status]
    .join(" ").toLowerCase().includes(query)));
  if (!nameMatch && !matches?.length && rows && !error) return null;
  const scheduled = matches?.filter(row => row.scheduled) ?? [];
  const running = (current && busy) || rows?.some(row => (row.conversationId ?? row.id) !== id && ["running", "queued"].includes(row.status));
  const home = "/chat/" + agent.id;
  return (
    <section className={s.group} aria-label={agent.name}>
      <div className={s.agent} data-active={current}>
        {!rail && <button aria-expanded={open} aria-label={(open ? "Collapse " : "Expand ") + agent.name}
          disabled={!!query} onClick={() => {
            sessionStorage.setItem(key, String(!expanded));
            expand(!expanded);
          }}><ChevronRight size={14} /></button>}
        <Link prefetch={false} title={agent.name} aria-label={agent.name}
          href={current ? home : href} aria-current={current && !id ? "page" : undefined}>
          <span className={s.initials}>{initials}</span>
          {!rail && <span>{agent.name}</span>}
          {running && <LoaderCircle aria-label="Working" size={13} className={s.running} />}
        </Link>
        {!rail && (agent.conversation || agent.dashboardChat) && (
          <Link className={s.new} href={home + "#conversation"} title="New chat" aria-label={"New chat with " + agent.name}><Plus size={16} /></Link>
        )}
      </div>
      {load && <div className={s.chats}>
        {error ? <button onClick={() => void refetch()}>Retry loading chats</button> :
          !matches ? <p><Shimmer className="chat-shimmer">Loading chats…</Shimmer></p> : !matches.length ? <p>No chats yet</p> : null}
        {matches && <ChatRows rows={matches.filter(row => !row.scheduled)} agent={agent} id={id} busy={busy} />}
        {!!scheduled.length && (
          <details open={!!query || scheduled.some(row => row.id === id)}>
            <summary>Scheduled · {scheduled.length}</summary>
            <ChatRows rows={scheduled} agent={agent} id={id} busy={busy} />
          </details>
        )}
      </div>}
    </section>
  );
}

function ChatRows({ rows, agent, id, busy }: Location & { rows: RunSummary[]; agent: Definition }) {
  const [limit, show] = useState(5);
  return <>
    {rows.map((row, i) => {
      const chat = row.conversationId ?? row.id;
      const selected = id === chat;
      if (!selected && i >= limit) return null;
      const working = selected ? busy : ["running", "queued"].includes(row.status);
      const Source = row.source && row.source !== "Dashboard" ? MessagesSquare : Monitor;
      const subject = chatTitle(row.subject || row.label || agent.name);
      return <Link key={chat} href={"/s/" + encodeURIComponent(chat)} prefetch={false}
        aria-current={selected ? "page" : undefined} title={subject}>
        <span>{subject}</span>
        <small>
          <Source size={12} aria-hidden />{row.source ?? "Dashboard"}
          {working ? <strong>Working</strong> : row.status === "completed" ? <span>· Done</span> : null}
          <time dateTime={row.createdAt} title={new Date(row.createdAt).toLocaleString()}>
            {recentTime(row.createdAt, Date.now())}
          </time>
        </small>
      </Link>;
    })}
    {rows.length > limit && <button onClick={() => show(limit + 10)}>Show more</button>}
  </>;
}

export function ChatWorkspace({ agents, active, id, busy, restore, title, schedulesHref, children }: Location & {
  agents: Definition[]; schedulesHref?: string; restore: boolean; title: string; children: ReactNode;
}) {
  const router = useRouter();
  const [collapsed, collapse] = useState(false);
  const [mobile, setMobile] = useState(false);
  const [query, search] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const searchButton = useRef<HTMLButtonElement>(null);
  const drawer = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const rail = !mobile && collapsed;
  const needle = query.trim().toLowerCase();
  useEffect(() => {
    const screen = matchMedia("(max-width: 900px)");
    const resize = () => setMobile(screen.matches);
    resize();
    screen.addEventListener("change", resize);
    collapse(localStorage.getItem("melon:rail") === "true");
    return () => screen.removeEventListener("change", resize);
  }, []);
  const agentId = active?.id;
  useEffect(() => {
    if (!agentId) return;
    if (restore) {
      const previous = sessionStorage.getItem("melon:last-agent");
      if (previous && agents.some(a => a.id === previous)) {
        const path = chatPath(sessionStorage.getItem("melon:view:" + previous), [previous]);
        if (path) { router.replace(path); return; }
      }
      router.replace("/chat/" + agentId);
      return;
    }
    const remember = () => {
      sessionStorage.setItem("melon:last-agent", agentId);
      sessionStorage.setItem("melon:view:" + agentId, location.pathname + location.hash);
    };
    remember();
    window.addEventListener("hashchange", remember);
    return () => window.removeEventListener("hashchange", remember);
  }, [agentId, id, restore, router, agents]);
  function toggle() {
    if (mobile) {
      if (drawer.current?.open) drawer.current.close();
      else drawer.current?.showModal();
    } else {
      localStorage.setItem("melon:rail", String(!collapsed));
      collapse(!collapsed);
    }
  }
  function closeSearch() {
    search("");
    setSearchOpen(false);
    searchButton.current?.focus();
  }
  function focusSearch() {
    setSearchOpen(true);
    if (mobile && !drawer.current?.open) drawer.current?.showModal();
    if (rail) toggle();
    requestAnimationFrame(() => input.current?.focus());
  }
  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (!(event.metaKey || event.ctrlKey) || event.altKey) return;
      if (event.key.toLowerCase() === "k") focusSearch();
      else if (event.key.toLowerCase() === "b" && !(event.target instanceof HTMLTextAreaElement)) toggle();
      else return;
      event.preventDefault();
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  });
  const sidebar = (
    <aside className={s.sidebar} aria-label="Chat navigation" data-rail={rail}
      onClick={event => {
        if (event.target instanceof Element && event.target.closest("a")) drawer.current?.close();
      }}>
      <div className={s.heading}>
        {!rail && <><h2>Chats</h2>
          <button aria-label="Search chats" ref={searchButton} aria-expanded={searchOpen}
            title="Search chats (⌘K / Ctrl+K)" onClick={searchOpen ? closeSearch : focusSearch}>
            <Search size={15} />
          </button>
        </>}
        <button aria-label={mobile ? "Close sidebar" : rail ? "Expand sidebar" : "Collapse sidebar"} onClick={toggle}>
          {mobile ? <X size={17} /> : rail ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}
        </button>
      </div>
      {rail ? <button aria-label="Search chats" onClick={focusSearch}><Search size={16} /></button> :
        searchOpen && <label className={s.search}><Search size={15} />
          <input ref={input} type="search" aria-label="Search chats" placeholder="Search agents and chats"
            value={query} onChange={event => search(event.target.value)}
            onKeyDown={event => {
              if (event.key === "Escape") { event.preventDefault(); closeSearch(); }
            }} />
        </label>}
      <nav className={s.groups} aria-label="Agents and chats">
        {agents.map(agent => <AgentGroup key={agent.id} agent={agent} active={active} id={id} busy={busy}
          defaultOpen={agents.length <= 4} query={rail ? "" : needle} rail={rail} />)}
        {needle && <p className={s.empty}>No matching chats</p>}
      </nav>
    </aside>
  );
  return <main className="chat-shell">
    <WorkspaceHeader schedulesHref={schedulesHref} title={title} active="chat" agentsHref="/agents" runsHref="/runs" chatHref="/chat" />
    <div className={s.layout}>
      {mobile ? <>
        <button className={s.menu} aria-label="Open sidebar" onClick={toggle}><Menu size={19} /></button>
        <dialog ref={drawer} className={s.drawer} aria-label="Chats"
          onClick={event => { if (event.target === drawer.current) drawer.current.close(); }}>
          {sidebar}
        </dialog>
      </> : sidebar}
      {children}
    </div>
  </main>;
}
