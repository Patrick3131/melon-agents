import * as Dialog from "@radix-ui/react-dialog";
import { Activity, Users, ChevronDown, ChevronsUpDown, FileText, Table2, Menu, Moon, Search, Sun, Undo2, X, Pin, Bot, PinOff } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Definition } from "@melon/agent-contract";
import { directory, pinnedDestination } from "../../lib/directory";
import { teamHref, teamLink, teamTab, type TeamTab } from "../../lib/teams";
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

export function Navigation({ agents, title, section, selected, current, mode, find, children }: {
  agents: Definition[]; title: string; section: string; selected?: string; current?: Definition;
  mode?: FinderMode; find: (mode?: FinderMode) => void; children: ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [drawer, show] = useState(false);
  const [pins, setPins] = useState<string[]>([]);
  const [sidebar, mount] = useState<HTMLDivElement | null>(null);
  const [draft, setDraft] = useState<ReturnType<typeof returnDraft>>();
  const opener = useRef<HTMLElement | null>(null);
  const menu = useRef<HTMLButtonElement>(null);
  const items = useMemo(() => directory(agents), [agents]);
  const teams = items.filter(item => item.kind === "team");
  const team = section === "teams" ? teams.find(t => t.name === selected)?.name ?? (!selected ? teams[0]?.name : undefined) : undefined;
  const [expanded, expand] = useState(false);
  const [positions] = useState(() => new Map<string,string>());
  const tab = teamTab(params?.get("tab"));
  // Remember in-page navigation only. Explicit links and Back take priority.
  useEffect(() => {
    if (!team) return;
    const url = teamHref(team) + window.location.search + window.location.hash;
    positions.set(teamHref(team), url);
    positions.set(teamLink(team, tab), url);
  }, [positions, team, tab, params]);
  function resume(name: string, target?: TeamTab) {
    const key = target ? teamLink(name, target) : teamHref(name);
    return positions.get(key) ?? key;
  }
  const allowed = pins.flatMap(href => pinnedDestination(href, agents, items) ?? []);
  const recipient = agents.find(agent => agent.id === draft?.agent);
  const location = draft && new URL(draft.href, "https://local.invalid");
  const showDraft = draft && recipient && location && (
    /^\/(s|chat)\//.test(location.pathname) ||
    items.some(item => item.href.split("?")[0] === location.pathname &&
      (item.kind !== "team" || recipient.groups?.includes(item.name)))
  ) && (location.pathname !== pathname || ["agent","role","skill","view","record","tab","chat","draft"].some(
    key => location.searchParams.get(key) !== (params?.get(key) ?? null)));
  function toggle(href: string) {
    const next = pins.includes(href) ? pins.filter(p => p !== href) : [...pins, href];
    setPins(next);
    localStorage.setItem("melon:workspace-pins", JSON.stringify(next));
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
      if (event.key === "Escape") expand(false);
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "k") return;
      event.preventDefault();
      if (!mode) {
        opener.current = document.activeElement as HTMLElement;
        show(false);
        find("browse");
      }
    }
    window.addEventListener("keydown", open);
    return () => window.removeEventListener("keydown", open);
  }, [find, mode]);
  useEffect(() => {
    if (!section) router.replace("/activity");
  }, [section, router]);
  const close = () => { show(false); expand(false); };
  const browse = (element: HTMLElement) => {
    opener.current = drawer ? menu.current : element;
    close();
    find("browse");
  };
  const draftLink = showDraft && <Link href={draft.href} aria-label={"Return to " + recipient.name + " draft"} title={"Return to " + recipient.name + " draft"} prefetch={false} onNavigate={close} className={s.draft}>
    <Undo2 size={15} aria-hidden/><span>Return to draft · {recipient.name}</span>
  </Link>;
  const nav = (mobile: boolean) => <nav aria-label="Dashboard" className={s.nav}>
    <div className={s.brand}>
      <svg width="26" height="26" viewBox="0 0 64 64" fill="currentColor" aria-hidden>
        <path d="M8 54V13C8 8.029 12.029 4 17 4H51C55.141 4 58.694 6.489 60.26 10.052L32 38 17 23V50L8 58.5V54ZM20 60L60 20V51C60 55.971 55.971 60 51 60H20Z" />
      </svg>
      <strong>{title}</strong>
      {mobile ? <button className={s.icon} onClick={close} aria-label="Close menu"><X size={17}/></button> :
        <button className={s.find} onClick={event => browse(event.currentTarget)} aria-keyshortcuts="Meta+k Control+k" title="Find (⌘K)">
          <Search size={14} aria-hidden/>Find
        </button>}
    </div>
    {!!teams.length && (team && !mobile ?
      <button className={s.switcher} aria-label={"Switch teams · " + team} aria-expanded={expanded} onClick={() => expand(!expanded)}>
        <Users size={16}/><span>{team}</span><ChevronsUpDown size={16}/>
      </button> :
      <button className={s.fold} aria-expanded={!expanded} onClick={() => expand(!expanded)}>Teams<ChevronDown size={14}/></button>)}
    {((team && !mobile) ? expanded : !expanded) && teams.length > 0 &&
      <div className={s.teams}>{teams.map(t => <Link className={s.primary} key={t.href} onNavigate={close}
        href={resume(t.name)} prefetch={false} aria-current={team === t.name ? "page" : undefined}>
        <Users size={16} aria-hidden/>{t.name}
      </Link>)}</div>}
    {!teams.length && <button className={s.primary} onClick={e => browse(e.currentTarget)}><Bot size={16}/>All agents</button>}
    {draftLink}
    {!mobile && <div ref={mount} className={s.slot}/>}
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
    <div className={s.footer}>
      <Link href="/activity" prefetch={false} onNavigate={close} className={s.primary}
        aria-current={["", "activity", "runs", "schedules", "s"].includes(section) ? "page" : undefined}><Activity size={17}/>Activity</Link>
      <Theme/>
    </div>
  </nav>;
  return <TeamControls.Provider value={{sidebar, pins, toggle, resume}}><div className={s.shell}>
    <aside className={s.desktop}>{nav(false)}</aside>
    <div className={s.mobile}>
      <Dialog.Root open={drawer} onOpenChange={open => { show(open); expand(false); }}>
        <Dialog.Trigger ref={menu} className={s.icon} aria-label="Open menu"><Menu size={19}/></Dialog.Trigger>
        <Dialog.Portal>
          <Dialog.Overlay className={s.overlay}/>
          <Dialog.Content className={s.drawer} aria-describedby={undefined}>
            <Dialog.Title className={s.sr}>Dashboard menu</Dialog.Title>{nav(true)}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
      <strong>{team ?? current?.name ?? title}</strong>
      <button className={s.icon} aria-label="Find" onClick={e => browse(e.currentTarget)}><Search size={18}/></button>
    </div>
    <main className={s.content}>{children}</main>
    {mode && <Finder mode={mode} items={items} activeTeam={team} opener={opener} close={() => find(undefined)}/>}
  </div></TeamControls.Provider>;
}
