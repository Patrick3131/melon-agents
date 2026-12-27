import * as Dialog from "@radix-ui/react-dialog";
import { Activity, CalendarClock, Folder, Menu, MessageSquarePlus, Moon, Search, Sun, Undo2, X } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Definition } from "@melon/agent-contract";
import { canChat, chatHref, directory, shortcuts } from "../../lib/directory";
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
  const [recent, setRecent] = useState<string[]>([]);
  const [limit, setLimit] = useState(9);
  const [draft, setDraft] = useState<ReturnType<typeof returnDraft>>();
  const opener = useRef<HTMLElement | null>(null);
  const menu = useRef<HTMLButtonElement>(null);
  const items = useMemo(() => directory(agents), [agents]);
  const active = section === "collections" ? "collection/" + selected : current && "agent/" + current.id;
  const allowed = pins.filter(pin => items.some(item => item.key === pin));
  const visible = shortcuts(items, allowed, recent, limit);
  const schedules = agents.some(agent => agent.scheduling);
  const recipient = agents.find(agent => agent.id === draft?.agent);
  const location = draft && new URL(draft.href, "https://local.invalid");
  const collection = location?.pathname.startsWith("/collections/") && items.some(item =>
    item.kind === "collection" && item.href === location.pathname);
  const showDraft = draft && recipient && location && (collection || /^\/(s|chat)\//.test(location.pathname)) &&
    (location.pathname !== pathname || (collection && params?.has("view") && location.searchParams.get("view") !== params.get("view")));

  useEffect(() => {
    const resize = () => setLimit(Math.min(9, Math.max(0,
      Math.floor((window.innerHeight - 225 - (showDraft ? 40 : 0)) / (window.innerWidth <= 700 ? 43 : 36)))));
    resize();
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, [showDraft]);
  useEffect(() => {
    setPins(readList(localStorage, "melon:pins"));
    // Freeze the recent order for this visit. A link never moves under the cursor.
    setRecent(readList(sessionStorage, "melon:recent"));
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
        opener.current = document.activeElement as HTMLElement;
        show(false);
        find("browse");
      }
    }
    window.addEventListener("keydown", open);
    return () => window.removeEventListener("keydown", open);
  }, [find, mode]);
  useEffect(() => {
    const valid = new Set(items.flatMap(item => [item.href, ...(item.agent && canChat(item.agent) ? [chatHref(item.agent)] : [])]));
    valid.add("/activity");
    if (schedules) valid.add("/schedules");
    if (section === "s" && current && pathname) {
      sessionStorage.setItem("melon:last", pathname);
      sessionStorage.setItem("melon:last-owner", current.id);
    } else if (!section) {
      const last = sessionStorage.getItem("melon:last") ?? "";
      const owner = sessionStorage.getItem("melon:last-owner");
      if (/^\/s\/[0-9a-f-]{36}$/i.test(last) && agents.some(agent => agent.id === owner)) {
        const controller = new AbortController();
        // Session visibility can change independently of directory access.
        void fetch("/api/conversations/" + last.slice(3), { signal: controller.signal, cache: "no-store" })
          .then(response => { if (!controller.signal.aborted) router.replace(response.ok ? last : "/activity"); })
          .catch(() => { if (!controller.signal.aborted) router.replace("/activity"); });
        return () => controller.abort();
      }
      router.replace(valid.has(last) ? last : "/activity");
    } else if (pathname && valid.has(pathname)) sessionStorage.setItem("melon:last", pathname);
    if (active && items.some(item => item.key === active)) {
      const others = readList(sessionStorage, "melon:recent").filter(key => key !== active && items.some(item => item.key === key));
      sessionStorage.setItem("melon:recent", JSON.stringify([active, ...others].slice(0, 9)));
    }
  }, [active, section, current, pathname, schedules, agents, items, router]);
  const close = () => show(false);
  const browse = (element: HTMLElement) => {
    opener.current = drawer ? menu.current : element;
    close();
    find("browse");
  };
  const draftLink = showDraft && <Link href={draft.href} aria-label={"Return to " + recipient.name + " draft"} title={"Return to " + recipient.name + " draft"} prefetch={false} onNavigate={close} className={s.draft}>
    <Undo2 size={15} aria-hidden/><span>Return to draft · {recipient.name}</span>
  </Link>;
  const nav = <nav aria-label="Dashboard" className={s.nav}>
    <div className={s.brand}>
      <span className="melon-mark" aria-hidden />
      <strong>{title}</strong><Theme/>
      {drawer && <button className={s.icon} onClick={close} aria-label="Close menu"><X size={17}/></button>}
    </div>
    <button className={s.find} onClick={event => browse(event.currentTarget)} aria-keyshortcuts="Meta+k Control+k">
      <Search size={15} aria-hidden/><span>Find agents or collections</span>
      {allowed.length > limit ? <b>+{allowed.length - limit} pinned</b> : <kbd>⌘K</kbd>}
    </button>
    <Link href="/activity" prefetch={false} onNavigate={close} className={s.primary}
      aria-current={["", "activity", "runs"].includes(section) ? "page" : undefined}><Activity size={17}/>Activity</Link>
    {schedules && <Link href="/schedules" prefetch={false} onNavigate={close} className={s.primary}
      aria-current={section === "schedules" ? "page" : undefined}><CalendarClock size={17}/>Schedules</Link>}
    {draftLink}
    {(["collection", "agent"] as const).map(kind => {
      const rows = visible.filter(item => item.kind === kind);
      if (!rows.length) return null;
      return <section className={s.group} key={kind}>
        <h2>{kind === "agent" ? "Agents" : "Collections"}</h2>
        {rows.map(({ key, name, agent, href, groups }) => {
          const duplicate = items.some(item => item.key !== key && item.name === name && item.kind === kind);
          const label = duplicate ? name + " · " + (groups.join(", ") || agent?.id || key.slice(11)) : name;
          return <div className={s.row} key={key} data-active={active === key}>
            <Link href={href} prefetch={false} title={label} onNavigate={close} aria-current={pathname === href ? "page" : undefined}>
              {agent ? <b aria-hidden>{name.split(/\s+/).slice(0,2).map(word => word[0]).join("")}</b> : <Folder size={16} aria-hidden/>}
              <span>{label}</span>
            </Link>
            {agent && canChat(agent) && <Link href={chatHref(agent)} prefetch={false} onNavigate={close} className={s.icon}
              title={"New chat with " + label} aria-label={"New chat with " + label}><MessageSquarePlus size={16}/></Link>}
          </div>;
        })}
      </section>;
    })}
  </nav>;
  return <div className={s.shell}>
    <aside className={s.desktop}>{nav}</aside>
    <div className={s.mobile}>
      <Dialog.Root open={drawer} onOpenChange={show}>
        <Dialog.Trigger ref={menu} className={s.icon} aria-label="Open menu"><Menu size={19}/></Dialog.Trigger>
        <Dialog.Portal>
          <Dialog.Overlay className={s.overlay}/>
          <Dialog.Content className={s.drawer} aria-describedby={undefined}>
            <Dialog.Title className={s.sr}>Dashboard menu</Dialog.Title>{nav}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
      {draftLink || <strong>{title}</strong>}
      <button className={s.icon} aria-label="Find agents or collections" onClick={e => browse(e.currentTarget)}><Search size={18}/></button>
    </div>
    <main className={s.content}>{children}</main>
    {mode && <Finder mode={mode} items={items} pins={allowed} opener={opener}
      close={() => find(undefined)} update={next => { setPins(next); localStorage.setItem("melon:pins", JSON.stringify(next)); }}/>}
  </div>;
}
