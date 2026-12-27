import * as Dialog from "@radix-ui/react-dialog";
import { ArrowDown, ArrowUp, Folder, Pin, Search, X, Workflow, Bot } from "lucide-react";
import Link from "next/link";
import { useRef, useState, type RefObject } from "react";
import { canChat, chatHref, matchDestination, type Destination } from "../../lib/directory";
import { Launch } from "../launch";
import s from "./navigation.module.css";

export type FinderMode = "browse" | "chat";

export function Finder({ mode, items, pins, update, close, opener }: {
  mode: FinderMode;
  items: Destination[];
  pins: string[];
  update: (pins: string[]) => void;
  close: () => void;
  opener: RefObject<HTMLElement | null>;
}) {
  const [query, search] = useState("");
  const [team, filter] = useState("");
  const [index, highlight] = useState<number>();
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const teams = [...new Set(items.flatMap(item => item.groups))].sort();
  const matches = items.flatMap(item => {
    if (mode === "chat" && (!item.agent || !canChat(item.agent))) return [];
    if (team && !item.groups.includes(team)) return [];
    const result = matchDestination(item, query);
    return result ? [result] : [];
  });
  const rank = (key: string) => pins.includes(key) ? pins.indexOf(key) : pins.length;
  matches.sort((a,b) => b.score - a.score || rank(a.item.key) - rank(b.item.key));
  const move = (from: number, by: number) => {
    const next = pins.slice();
    next.splice(from + by, 0, ...next.splice(from, 1));
    update(next);
  };
  return <Dialog.Root open onOpenChange={open => { if (!open) close(); }}>
    <Dialog.Portal>
      <Dialog.Overlay className={s.overlay} />
      <Dialog.Content className={s.finder} aria-describedby={undefined}
        onOpenAutoFocus={e => {
          e.preventDefault();
          opener.current ??= document.activeElement as HTMLElement;
          input.current?.focus();
        }}
        onCloseAutoFocus={e => { e.preventDefault(); opener.current?.focus(); opener.current = null; }}>
        <div className={s.heading}>
          <Dialog.Title>{mode === "chat" ? "New chat" : "Find agents or collections"}</Dialog.Title>
          <Dialog.Close aria-label="Close" className={s.icon}><X size={18}/></Dialog.Close>
        </div>
        <div className={s.search}>
          <Search size={16} aria-hidden />
          <input ref={input} type="search" value={query} aria-label="Search by name or task" placeholder="Search by name or task"
            onChange={event => { search(event.target.value); highlight(undefined); list.current?.scrollTo(0,0); }}
            onKeyDown={event => {
              if (!matches.length || event.nativeEvent.isComposing) return;
              if (event.key === "Enter") {
                event.preventDefault();
                list.current?.children[index ?? 0]?.querySelector("a")?.click();
              }
              if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
              event.preventDefault();
              const next = ((index ?? (event.key === "ArrowDown" ? -1 : 0)) +
                (event.key === "ArrowDown" ? 1 : -1) + matches.length) % matches.length;
              highlight(next);
              list.current?.children[next]?.scrollIntoView({ block: "nearest" });
            }}/>
          {teams.length > 0 && <select value={team} aria-label="Team" onChange={e => { filter(e.target.value); highlight(undefined); }}>
            <option value="">All teams</option>
            {teams.map(group => <option key={group}>{group}</option>)}
          </select>}
        </div>
        <ul className={s.matches} ref={list} aria-label="Matches">
          {!matches.length && <li>No matches. Try another name or task.</li>}
          {matches.map(({ item, hint }, i) => {
            const { agent, key, name, groups, purpose } = item;
            const pos = pins.indexOf(key);
            const pinned = pos >= 0;
            const Icon = !agent ? Folder : agent.kind === "workflow" ? Workflow : Bot;
            const chat = agent && canChat(agent) ? chatHref(agent) : undefined;
            const profile = item.href + (hint?.role ? "#role/" + encodeURIComponent(hint.role) : "");
            const label = (pinned ? "Unpin " : "Pin ") + name;
            return <li key={key} data-active={index === i}>
              <Link className={s.match} prefetch={false} href={mode === "chat" && chat ? chat : profile} onNavigate={close}>
                <Icon size={17} aria-hidden />
                <span>
                  <strong>{name}</strong>
                  <small>{[!agent ? "Collection" : agent.kind === "workflow" ? "Workflow" : agent.channelOnly && !chat ? agent.channelOnly.channel : "Agent", ...groups].join(" · ")}</small>
                  <span>{hint?.text || purpose}</span>
                </span>
              </Link>
              <div className={s.actions}>
                {chat && <Link className={s.link} href={mode === "chat" ? profile : chat} prefetch={false} onNavigate={close}>
                  {mode === "chat" ? "Profile" : "New chat"}
                </Link>}
                {agent && !chat && !agent.channelOnly && <Launch defs={[agent]} onLaunched={close} />}
                {mode === "browse" && <>
                  {pinned && pins.length > 1 && <>
                    <button className={s.icon} aria-label={"Move " + name + " up"} disabled={!pos} onClick={() => move(pos,-1)}><ArrowUp size={15}/></button>
                    <button className={s.icon} aria-label={"Move " + name + " down"} disabled={pos === pins.length - 1} onClick={() => move(pos,1)}><ArrowDown size={15}/></button>
                  </>}
                  <button className={s.icon} aria-label={label} title={label} aria-pressed={pinned}
                    onClick={() => update(pinned ? pins.filter(p => p !== key) : [...pins, key])}>
                    <Pin size={16} fill={pinned ? "currentColor" : "none"}/>
                  </button>
                </>}
              </div>
            </li>;
          })}
        </ul>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
