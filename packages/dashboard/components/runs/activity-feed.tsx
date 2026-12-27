"use client";

import { Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowUpRight, CalendarClock, CircleAlert, CircleCheck, CircleDashed, MessageSquare, Play, Search, SlidersHorizontal } from "lucide-react";
import type { ActivityPage, ActivitySummary, Definition } from "@melon/agent-contract";
import { agentLabels } from "../../lib/directory";
import { api } from "../../lib/api";
import { chatTitle } from "../../lib/chat-navigation";
import { Button } from "../ui/button";
import s from "./activity-feed.module.css";

type Props = { agents: Definition[]; start: ReactNode };
const types = ["all", "chats", "runs"] as const;
const statuses = ["running", "queued", "completed", "failed", "cancelled", "waiting", "dispatched", "unavailable", "refused", "ignored"];
const title = (text: string) => text[0].toUpperCase() + text.slice(1);
const time = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const date = new Intl.DateTimeFormat(undefined, { weekday: "long", month: "short", day: "numeric", year: "numeric" });
const identity = (row: ActivitySummary) => JSON.stringify([row.agentId, row.kind, row.id]);

function dateLabel(value: string) {
  const day = new Date(value);
  const today = new Date();
  if (day.toDateString() === today.toDateString()) return "Today";
  today.setDate(today.getDate() - 1);
  return day.toDateString() === today.toDateString() ? "Yesterday" : date.format(day);
}

function Row({ row, agent, remember }: { row: ActivitySummary; agent: string; remember: () => void }) {
  const { kind, status } = row;
  const chat = row.conversationId ? "/s/" + encodeURIComponent(row.conversationId) +
    (row.turnId ? "#turn-" + encodeURIComponent(row.turnId) : "") : undefined;
  const href = kind === "schedule" ? "/schedules?" + new URLSearchParams({ agent: row.agentId, occurrence: row.id })
    : kind === "chat" ? chat! : "/runs/" + encodeURIComponent(row.id);
  const Icon = kind === "schedule" ? CalendarClock : kind === "chat" ? MessageSquare : Play;
  const State = status === "completed" ? CircleCheck : status === "failed" || status === "refused" ? CircleAlert : CircleDashed;
  const label = kind === "schedule" ? "Scheduled run" : kind === "chat" ? (row.scheduled ? "Scheduled chat" : "Chat")
    : chat ? "Chat turn" : "Run";
  const subject = chatTitle(row.subject) || agent;
  const details = [agent !== subject && agent, label, row.source !== "Dashboard" && row.source,
    row.readOnly && "Read only"].filter(Boolean).join(" · ");
  return <li className={s.item} data-record={identity(row)}>
    <Link href={href} prefetch={false} onNavigate={remember} className={s.row}>
      <span className={s.icon} aria-hidden><Icon size={16} /></span>
      <span className={s.text}>
        <strong>{subject}</strong>
        <span className={s.meta}>{details}</span>
      </span>
      {status && <span className={s.status} data-status={status}>
        <State size={13} aria-hidden />{title(status)}
      </span>}
      <time dateTime={row.createdAt} title={new Date(row.createdAt).toLocaleString()}>
        {time.format(new Date(row.createdAt))}
      </time>
    </Link>
    {kind === "run" && chat && row.turnId && <Link href={chat} prefetch={false} onNavigate={remember}
      className={s.turn} aria-label={"Open chat turn for " + subject} title="Open chat turn">
      <ArrowUpRight size={16} aria-hidden />
    </Link>}
  </li>;
}

function Feed({ agents, start }: Props) {
  const params = useSearchParams();
  const client = useQueryClient();
  const list = useRef<HTMLUListElement>(null);
  const type = types.find(t => t === params?.get("type")) ?? "all";
  const team = params?.get("team") || "";
  const agent = params?.get("agent") || "";
  const status = statuses.find(value => value === params?.get("status")) ?? "";
  const teams = [...new Set(agents.flatMap(a => a.groups ?? []))].sort();
  const choices = agents.filter(a => !team || a.groups?.includes(team));
  const names = agentLabels(agents);
  const [expanded, setExpanded] = useState(false);
  const applied = [type !== "all" && title(type), team, names.get(agent), status && title(status)].filter(Boolean);
  const scope = agents.map(a => a.id).join(",");
  const searchKey = ["activity-search", scope];
  const [search, setSearch] = useState(() => client.getQueryData<string>(searchKey) ?? "");
  const [q, setQ] = useState(search.trim());
  useEffect(() => {
    const timer = setTimeout(() => setQ(search.trim()), search.trim() ? 200 : 0);
    return () => clearTimeout(timer);
  }, [search]);
  function edit(value: string) {
    setSearch(value);
    client.setQueryData(searchKey, value);
  }
  function change(next: Record<string, string>) {
    const url = new URLSearchParams({ type, team, agent, status, ...next });
    for (const [k, v] of [...url]) if (!v || (k === "type" && v === "all")) url.delete(k);
    window.history.replaceState(null, "", "/activity" + (url.size ? "?" + url : ""));
  }
  const filters = { type, agent, team, status, q };
  const page = useInfiniteQuery({
    queryKey: ["activity", scope, filters],
    initialPageParam: "",
    enabled: search.trim() === q,
    queryFn: ({ pageParam, signal }) => {
      const query = new URLSearchParams({ ...filters, status: status || "all" });
      if (pageParam) query.set("cursor", pageParam);
      return api<ActivityPage>("activity?" + query, { signal });
    },
    getNextPageParam: page => page.next,
    staleTime: 0,
    refetchInterval: query => {
      const pages = query.state.data?.pages;
      if (!pages || pages.length > 1) return false;
      return pages[0].rows.some(row => row.status === "running" || row.status === "queued") ? 5000 : 60000;
    },
  });
  const denied = page.error && [401, 403, 404].includes((page.error as { status?: number }).status ?? 0);
  const pages = denied ? [] : page.data?.pages ?? [];
  const rows = pages.flatMap(p => p.rows);
  const filtered = !!(q || agent || team || status);
  const restoreKey = ["activity-return", scope, filters];
  useEffect(() => {
    const key = ["activity-return", scope, { type, agent, team, status, q }];
    const record = client.getQueryData<string>(key);
    if (!record || !list.current) return;
    const link = [...list.current.querySelectorAll<HTMLElement>("[data-record]")]
      .find(row => row.dataset.record === record)?.querySelector("a");
    if (!link) return;
    client.removeQueries({ queryKey: key, exact: true });
    link.focus({ preventScroll: true });
    link.scrollIntoView({ block: "nearest" });
  }, [client, scope, type, agent, team, status, q, rows.length]);
  return <section className={s.feed} aria-labelledby="activity-title">
    <div className={s.header}><h1 id="activity-title">Activity</h1><div className={s.actions}>{start}</div></div>
    <div className={s.filters}>
      <label className={s.search}><Search size={16} aria-hidden />
        <input aria-label="Search activity" type="search" placeholder="Search activity" maxLength={250}
          value={search} onChange={event => edit(event.target.value)} />
      </label>
      <Button aria-expanded={expanded} aria-controls="activity-filters" onClick={() => setExpanded(!expanded)}>
        <SlidersHorizontal size={15} aria-hidden/> Filters{applied.length > 0 && " (" + applied.length + ")"}
      </Button>
      {!!applied.length && <button className={s.clear} onClick={() => change({type: "all", team: "", agent: "", status: ""})}>Clear filters</button>}
      {!expanded && !!applied.length && <span className={s.tags}>{applied.join(" · ")}</span>}
    </div>
    <div id="activity-filters" hidden={!expanded} className={s.filters}>
      <div role="group" aria-label="Activity type" className={s.switcher}>
        {types.map(t => <button key={t} aria-pressed={type === t}
          onClick={() => change({ type: t })}>{title(t)}</button>)}
      </div>
      <div className={s.selects}>
        {teams.length > 0 && <select aria-label="Filter by team" value={team} onChange={event => {
          const value = event.target.value;
          const keep = !value || agents.find(a => a.id === agent)?.groups?.includes(value);
          change({ team: value, agent: keep ? agent : "" });
        }}>
          <option value="">All teams</option>
          {teams.map(name => <option key={name}>{name}</option>)}
        </select>}
        {(choices.length > 1 || agent) && <select aria-label="Filter by agent" value={agent}
          onChange={event => change({ agent: event.target.value })}>
          <option value="">All agents</option>
          {choices.map(a => <option key={a.id} value={a.id}>{names.get(a.id)}</option>)}
        </select>}
        <select aria-label="Filter by status" value={status} onChange={event => change({ status: event.target.value })}>
          <option value="">All statuses</option>
          {statuses.map(value => <option key={value} value={value}>{title(value)}</option>)}
        </select>
      </div>
    </div>
    {pages.some(p => p.schedulesUnavailable) && <p className={s.notice} role="status">
      Some scheduled runs are unavailable. <button onClick={() => void page.refetch()}>Retry</button>
    </p>}
    {page.isError && <p className={s.notice} role="alert">
      {denied ? "Activity is unavailable for this account." : "Activity couldn't load."}{" "}
      <button onClick={() => void page.refetch()}>Retry</button>
    </p>}
    {page.isPending ? <p role="status" className={s.empty}>Loading activity…</p>
      : !rows.length && !page.isError ? <div className={s.empty} role="status">
        <h2>{filtered ? "No matching activity" : type === "all" ? "No activity yet" : "No " + type + " yet"}</h2>
        {filtered || type !== "all" ? <Button onClick={() => { edit(""); change({ type: "all", agent: "", team: "", status: "" }); }}>Reset search and filters</Button>
          : <p>Conversations and runs will appear here.</p>}
      </div>
      : <ul ref={list} className={s.rows} aria-label="Recent activity" aria-busy={page.isFetching || search.trim() !== q}>
        {rows.map((row, i) => {
          const label = dateLabel(row.createdAt);
          return <DayEntry key={identity(row)}
            label={i === 0 || dateLabel(rows[i - 1].createdAt) !== label ? label : undefined}>
            <Row row={row} agent={names.get(row.agentId) ?? row.agentId} remember={() => client.setQueryData(restoreKey, identity(row))} />
          </DayEntry>;
        })}
      </ul>}
    {page.hasNextPage && !denied && <div className={s.more}><Button disabled={page.isFetching}
      onClick={() => void page.fetchNextPage()}>{page.isFetchingNextPage ? "Loading…" : "Load more"}</Button></div>}
  </section>;
}

function DayEntry({ label, children }: { label?: string; children: ReactNode }) {
  return <>{label && <li className={s.day}><h2>{label}</h2></li>}{children}</>;
}

export function ActivityFeed(props: Props) {
  return <Suspense fallback={<p role="status">Loading activity…</p>}><Feed {...props} /></Suspense>;
}
