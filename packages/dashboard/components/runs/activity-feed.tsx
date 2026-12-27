"use client";

import { Suspense, useEffect, useMemo, useRef, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowUpRight, CalendarClock, ChevronRight, CircleAlert, CircleCheck, CircleDashed, MessageSquare, Play, Search } from "lucide-react";
import type { ActivitySummary, Definition } from "@melon/agent-contract";
import { humanize } from "../../lib/activity";
import { scopedPath, teamLink } from "../../lib/teams";
import { agentLabels, canChat } from "../../lib/directory";
import { activityChatHref, activityRunHref, chatTitle } from "../../lib/chat-navigation";
import { Button } from "../ui/button";
import { ActivityControls } from "./activity-feed-controls";
import { useActivityPage } from "./use-activity-page";
import s from "./activity-feed.module.css";

type Props = { agents: Definition[]; start: ReactNode; chooseAgent?: () => void };
const types = ["all", "chats", "runs"] as const;
const statuses = ["running", "queued", "completed", "failed", "cancelled", "waiting", "dispatched", "unavailable", "refused", "ignored"];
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

function Row({ row, agent, groups, team, remember }: {
  row: ActivitySummary; agent: string; groups?: string[]; team: string; remember: () => void;
}) {
  const { kind, status } = row;
  const chat = activityChatHref(row, groups, team);
  const href = kind === "chat" ? chat! : activityRunHref(row, groups, team);
  const Icon = kind === "schedule" ? CalendarClock : kind === "chat" ? MessageSquare : Play;
  const State = status === "completed" ? CircleCheck : status === "failed" || status === "refused" ? CircleAlert : CircleDashed;
  const label = kind === "schedule" ? "Scheduled run" : kind === "chat" ? (row.scheduled ? "Scheduled chat" : "Chat")
    : chat ? "Chat turn" : "Run";
  const subject = chatTitle(row.subject) || agent;
  const details = [!team && groups?.length && groups.join(", "), agent !== subject && agent, label, row.source !== "Dashboard" && row.source,
    row.readOnly && "Read only"].filter(Boolean).join(" · ");
  return <li className={s.item} data-record={identity(row)}>
    <Link href={href} prefetch={false} onNavigate={remember} className={s.row}>
      <span className={s.icon} aria-hidden><Icon size={16} /></span>
      <span className={s.text}>
        <strong>{subject}</strong>
        <span className={s.meta}>{details}</span>
      </span>
      {status && <span className={s.status} data-status={status}>
        <State size={13} aria-hidden />{humanize(status)}
      </span>}
      <time dateTime={row.createdAt} title={new Date(row.createdAt).toLocaleString()}>
        {time.format(new Date(row.createdAt))}
      </time>
    </Link>
    {kind !== "chat" && chat && <Link href={chat} prefetch={false} onNavigate={remember}
      className={s.turn} aria-label={(row.turnId ? "Open chat turn for " : "Open chat for ") + subject}
      title={row.turnId ? "Open chat turn" : "Open chat"}>
      <ArrowUpRight size={16} aria-hidden />
    </Link>}
  </li>;
}

function StartChoices({ agents, team, names, chooseAgent }: Omit<Props, "start"> & {
  team: string; names: Map<string, string>;
}) {
  if (!agents.length) return <p className={s.empty} role="status">No agents are available.</p>;
  const canStart = (a: Definition) => !!chooseAgent && canChat(a);
  const chats = agents.filter(canStart);
  const visible = [...chats, ...agents.filter(a => !canStart(a))].slice(0, 3);
  return <div className={s.starters}>
    <h2><span role="status">{chats.length ? "Choose an agent to get started" : "No chats or runs yet"}</span></h2>
    <ul className={s.rows} aria-label="Available agents">
      {visible.map(a => {
        const chat = canStart(a);
        const owner = team || a.groups?.[0] || "";
        const name = names.get(a.id);
        const href = teamLink(owner, chat ? "chats" : "members", { agent: a.id });
        return <li key={a.id} className={s.item}>
          <Link className={s.row} href={href} prefetch={false}>
            <span className={s.text}>
              <strong>{name}{!team && (name === a.name || (a.groups?.length ?? 0) > 1) &&
                <small>{owner || "Independent"}</small>}</strong>
              <span className={s.meta}>{a.description}</span>
            </span>
            <span className={s.action}>{chat ? "Chat" : "View profile"}<ChevronRight size={14} aria-hidden /></span>
          </Link>
        </li>;
      })}
    </ul>
    {chats.length > visible.length && <Button onClick={chooseAgent}>
      <Search size={15} aria-hidden /> Search all {chats.length} agents by task
    </Button>}
  </div>;
}

function Feed({ agents, start, chooseAgent }: Props) {
  const params = useSearchParams();
  const client = useQueryClient();
  const list = useRef<HTMLUListElement>(null);
  const type = types.find(t => t === params?.get("type")) ?? "all";
  const team = params?.get("team") || "";
  const agent = params?.get("agent") || "";
  const status = statuses.find(value => value === params?.get("status")) ?? "";
  const choices = useMemo(() => agents.filter(a => !team || a.groups?.includes(team)), [agents, team]);
  const names = agentLabels(choices);
  const scope = useMemo(() => choices.map(a => a.id), [choices]);
  const q = params?.get("q")?.trim().slice(0, 250) ?? "";
  function change(next: Record<string, string>) {
    const selection = { type, agent, status, q, ...next };
    window.history.replaceState(null, "", scopedPath("/activity", team, {
      type: selection.type === "all" ? undefined : selection.type,
      agent: selection.agent || undefined, status: selection.status || undefined, q: selection.q || undefined,
    }));
  }
  const filters = { type, agent, team, status, q };
  const { page, denied, pages, rows } = useActivityPage(scope, filters);
  const partial = pages.some(p => p.schedulesUnavailable);
  function empty() {
    if (page.isPending) return <p role="status" className={s.empty}>Loading chats and runs…</p>;
    if (page.isError || partial || page.hasNextPage) return null;
    const filtered = q || status || (agent && !names.has(agent));
    if (filtered || type !== "all") return <div className={s.empty} role="status">
      <h2>{filtered ? "No matching results" : "No " + type + " yet"}</h2>
      <Button onClick={() => change({ type: "all", agent: names.has(agent) ? agent : "", q: "", status: "" })}>
        Show all chats and runs
      </Button>
    </div>;
    return <StartChoices agents={agent ? choices.filter(a => a.id === agent) : choices}
      team={team} names={names} chooseAgent={chooseAgent} />;
  }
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
    <div className={s.header}>
      <h1 id="activity-title">{team || agent ? "Chats & runs" : "All chats & runs"}</h1>
      <div className={s.actions}>{start}</div>
    </div>
    <ActivityControls label="History view" names={names} agent={agent} status={status} statuses={statuses}
      change={(agent, status) => change({ agent, status })}
      query={q ? { text: q, clear: () => change({ q: "" }) } : undefined}>
      {types.map(t => <button key={t} aria-pressed={type === t}
        onClick={() => change({ type: t })}>{humanize(t)}</button>)}
    </ActivityControls>
    {partial && <p className={s.notice} role="status">
      Some scheduled runs are unavailable. <button onClick={() => void page.refetch()}>Retry</button>
    </p>}
    {page.isError && <p className={s.notice} role="alert">
      {denied ? "History is unavailable for this account." : "Couldn’t load chats and runs."}{" "}
      <button onClick={() => void page.refetch()}>Retry</button>
    </p>}
    {!rows.length ? empty()
      : <ul ref={list} className={s.rows} aria-label="Chats and runs" aria-busy={page.isFetching}>
        {rows.map((row, i) => {
          const label = dateLabel(row.createdAt);
          return <DayEntry key={identity(row)}
            label={i === 0 || dateLabel(rows[i - 1].createdAt) !== label ? label : undefined}>
            <Row row={row} agent={names.get(row.agentId) ?? row.agentId} team={team}
              groups={agents.find(a => a.id === row.agentId)?.groups}
              remember={() => client.setQueryData(restoreKey, identity(row))} />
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
  return <Suspense fallback={<p role="status">Loading chats and runs…</p>}><Feed {...props} /></Suspense>;
}
