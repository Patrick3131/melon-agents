"use client";
import { Fragment, useEffect, useState } from "react";
import { CalendarPlus, ChevronRight } from "lucide-react";
import { useInfiniteQuery, useMutation, useQueries, useQueryClient } from "@tanstack/react-query";
import type { ScheduleRecord } from "eve/schedules";
import { api } from "../../lib/api";
import { Button } from "../ui/button";
import { useSearchParams } from "next/navigation";
import { scopedPath, teamLink } from "../../lib/teams";
import { scheduleListHref } from "../../lib/chat-navigation";
import { ActivityControls } from "../runs/activity-feed-controls";
import { agentLabels, canChat } from "../../lib/directory";
import { duration } from "../../lib/activity";
import { resultsPath } from "../chat/result-item";
import type { ResultTable, AgentStatus, Definition, ScheduleRun } from "@melon/agent-contract";
import Link from "next/link";

import { repeatOptions, simpleCron, scheduleLabel, scheduleSources, scheduleBatch, scheduleGroup, attributedOutputs, type Task, type ScheduleRow } from "../../lib/schedules";
import { Dialog, DialogContent, DialogTitle, DialogDescription, DialogTrigger } from "../ui/dialog";
import styles from "./scheduled-tasks.module.css";

type Page = { data: Task[]; history?: ScheduleRun[]; cursor: string | null };
type Action = {
  action: "disable" | "enable" | "delete" | "update";
  name: string;
  scheduleId: string;
  workspace?: boolean;
  expression?: ScheduleRecord["expression"];
};

function request<T>(id: string, input: Action | { action: "list"; cursor?: string; workspace?: boolean }, signal?: AbortSignal) {
  return api<T>("schedules/" + encodeURIComponent(id), {
    method: "POST",
    headers: { "content-type": "application/json", "x-melon-workbench": "dashboard" },
    body: JSON.stringify(input),
    signal,
  });
}

function Timing({
  task,
  save,
  cancel,
  busy,
}: {
  task: ScheduleRecord;
  save: (expression: ScheduleRecord["expression"]) => void;
  cancel: () => void;
  busy: boolean;
}) {
  const expr = task.expression;
  const preset = expr.type === "cron" ? simpleCron(expr.cron) : undefined;
  const [day, select] = useState(preset?.day ?? "custom");
  return (
    <form
      className={styles.editTime}
      onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const timezone = String(form.get("timezone")).trim();
        if (expr.type === "single") return save({ type: "single", at: String(form.get("at")), timezone });
        const [hour, minute] = String(form.get("time")).split(":");
        const cron =
          day === "custom" ? String(form.get("cron")) : Number(minute) + " " + Number(hour) + " * * " + day;
        save({ type: "cron", cron, timezone });
      }}
    >
      {expr.type === "single" ? (
        <label>
          Run at
          <input required type="datetime-local" name="at" defaultValue={expr.at} />
        </label>
      ) : (
        <>
          <label>
            Repeat
            <select value={day} onChange={(e) => select(e.target.value)}>
              {Array.from(repeatOptions, ([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
              <option value="custom">Custom</option>
            </select>
          </label>
          {day === "custom" ? (
            <label>
              Cron
              <input required name="cron" defaultValue={expr.cron} />
            </label>
          ) : (
            <label>
              Time
              <input
                required
                name="time"
                type="time"
                defaultValue={preset?.time ?? "09:00"}
              />
            </label>
          )}
        </>
      )}
      <label>
        Time zone
        <input required name="timezone" defaultValue={expr.timezone ?? "UTC"} />
      </label>
      <Button disabled={busy} variant="primary">
        Save
      </Button>
      <Button type="button" disabled={busy} onClick={cancel}>
        Cancel
      </Button>
    </form>
  );
}

function Actions({ task, title, agent }: Pick<ScheduleRow, "title" | "agent"> & { task: Task }) {
  const client = useQueryClient();
  const [open, show] = useState(false);
  const [editing, edit] = useState(false);
  const change = useMutation({
    mutationFn: (action: Omit<Action, "name" | "scheduleId">) => request(agent.id, { ...action, name: task.name, scheduleId: task.scheduleId, workspace: task.workspace }),
    onSuccess: async () => {
      show(false);
      await client.invalidateQueries({ queryKey: ["schedules"] });
    },
  });
  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        show(value);
        if (value) {
          edit(false);
          change.reset();
        }
      }}
    >
      <DialogTrigger className={styles.manage} disabled={change.isPending} aria-label={["Manage " + title, task.managedBy, task.destination].filter(Boolean).join(" · ")}>
        Manage
      </DialogTrigger>
      <DialogContent>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>
          {agent.name} · {timing(task.expression)} · {task.expression.timezone ?? "UTC"}
          {task.managedBy && <> · Managed by {task.managedBy} · {task.destination}</>}
        </DialogDescription>
        {editing ? (
          <Timing
            task={task}
            busy={change.isPending}
            cancel={() => {
              edit(false);
              change.reset();
            }}
            save={(expression) => change.mutate({ action: "update", expression })}
          />
        ) : (
          <div className={styles.actions}>
            {task.state !== "completed" && (
              <>
                <Button
                  disabled={change.isPending}
                  onClick={() => change.mutate({ action: task.state === "active" ? "disable" : "enable" })}
                >
                  {task.state === "active" ? "Pause" : "Resume"}
                </Button>
                <Button disabled={change.isPending} onClick={() => edit(true)}>
                  Edit timing
                </Button>
              </>
            )}
            <Button
              disabled={change.isPending}
              onClick={() => {
                if (window.confirm("Remove “" + title + "” from scheduled tasks?"))
                  change.mutate({ action: "delete" });
              }}
            >
              Remove
            </Button>
          </div>
        )}
        {change.error && <p role="alert">Couldn’t update the task. Check the timing and try again.</p>}
      </DialogContent>
    </Dialog>
  );
}

function timing(expression: ScheduleRecord["expression"]) {
  return expression.type === "cron" ? scheduleLabel(expression.cron) : expression.at.replace("T", " ");
}

function RunTime({ at, zone }: { at?: number; zone: string }) {
  if (at == null || !Number.isFinite(at)) return <>—</>;
  return <time dateTime={new Date(at).toISOString()}>
    {new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: zone }).format(at)}
  </time>;
}

function Issues({ run }: { run: ScheduleRun }) {
  return run.issues?.length ? <ul className={styles.issues}>
    {run.issues.map(({ message, source }, index) => (
      <li key={index}>
        {message}
        {source && /^https?:\/\//i.test(source.href) && (
          <a className="result-link" href={source.href} target="_blank" rel="noopener noreferrer">
            {source.label} ↗
          </a>
        )}
      </li>
    ))}
  </ul> : null;
}

function Outputs({ agent, run, team }: { agent: Definition; run: ScheduleRun; team: string }) {
  const sources = !run.outputs && run.conversationId && run.turnId ?
    agent.resources?.filter(resource => resource.highlights) ?? [] : [];
  const queries = useQueries({
    queries: sources.map(resource => ({
      queryKey: ["scheduled-outputs", agent.id, resource.id, run.id],
      queryFn: async ({ signal }: { signal: AbortSignal }) => {
        const tables = await api<ResultTable[]>(resultsPath(agent.id, resource.id), { signal });
        return attributedOutputs(agent.id, run, tables)
          .map(item => ({ resource: resource.id, record: item.id }));
      },
    })),
  });
  const outputs = run.outputs ?? queries.flatMap(query => query.error ? [] : query.data ?? []);
  return <>
    {queries.some(query => query.isPending) && <small role="status">Loading linked records…</small>}
    {queries.some(query => query.error) && <small role="status">Some records are unavailable.</small>}
    {outputs.map(({ resource, record }) => {
      const table = agent.resources?.find(item => item.id === resource);
      if (!table || table.folder) return null;
      const href = teamLink(team, "tables", { agent: agent.id, view: resource, record });
      return <Link prefetch={false} key={href} className="result-link" href={href}>
        {table.label ?? table.name} · {record}
      </Link>;
    })}
  </>;
}

function ScheduleDetails({ agent, run, row, team }: { agent: Definition; run: ScheduleRun; row?: ScheduleRow; team: string }) {
  return <section className={styles.occurrence} aria-label="Scheduled run details">
    <h2>{run.name}</h2>
    <p>{agent.name} · <strong data-state={run.outcome}>{run.outcome}</strong></p>
    <Issues run={run} />
    <dl>
      {run.managedBy && <div><dt>Managed by</dt><dd>{run.managedBy === agent.name ? "This agent" : run.managedBy}</dd></div>}
      {run.destination && <div><dt>Delivery</dt><dd>{run.destination}</dd></div>}
      {run.scheduledAt != null && <div><dt>Scheduled for</dt><dd><RunTime at={run.scheduledAt} zone={run.timezone} /> · {run.timezone}</dd></div>}
      <div><dt>{run.startedAt ? "Started" : "Recorded"}</dt><dd><RunTime at={run.startedAt ?? run.ranAt} zone={run.timezone} /> · {run.timezone}</dd></div>
      {run.durationMs != null && <div><dt>Duration</dt><dd>{duration(run.durationMs)}</dd></div>}
    </dl>
    <div className={styles.links}>
      {row?.task && <Link className="result-link" href={scopedPath("/schedules", team, { agent: agent.id, job: row.task.scheduleId })}>View schedule</Link>}
      {run.conversationId && <Link prefetch={false} className="result-link"
        href={teamLink(team, "chats", { chat: run.conversationId }) + (run.turnId ? "#turn-" + encodeURIComponent(run.turnId) : "")}>
        {run.turnId ? "Open source turn" : "Open conversation"}
      </Link>}
      {run.externalUrl && /^https?:\/\//i.test(run.externalUrl) &&
        <a className="result-link" href={run.externalUrl} target="_blank" rel="noreferrer">Open source ↗</a>}
      <Outputs agent={agent} run={run} team={team} />
    </div>
  </section>;
}

type ListScope = { team: string; labels: Map<string, string> };

function ScheduleInChat({ agents, team, labels }: ListScope & { agents: Definition[] }) {
  const owners = agents.filter(agent => canChat(agent) && agent.scheduling?.state === "ready");
  if (!owners.length) return null;
  const href = (agent: Definition) => teamLink(team, "chats", {agent:agent.id, intent:"schedule"});
  const label = <><CalendarPlus size={16} aria-hidden /> New schedule</>;
  if (owners.length === 1) return <Button asChild variant="primary"><Link href={href(owners[0])}>{label}</Link></Button>;
  return <Dialog>
    <DialogTrigger asChild>
      <Button variant="primary">{label}</Button>
    </DialogTrigger>
    <DialogContent>
      <DialogTitle>Who should run this task?</DialogTitle>
      <DialogDescription>
        Choose an agent, then describe the task and timing in chat.
      </DialogDescription>
      <div className={styles.owners}>
        {owners.map(agent => <Link key={agent.id} prefetch={false} href={href(agent)}>
          <span>{labels.get(agent.id)}<small>{agent.description}</small></span>
          <ChevronRight size={16} aria-hidden />
        </Link>)}
      </div>
    </DialogContent>
  </Dialog>;
}

function Tasks({ rows, team, labels, detail }: ListScope & { rows: ScheduleRow[]; detail: boolean }) {
  return <table className={styles.table} aria-label="Planned schedules">
    <thead><tr>
      <th>Task and agent</th><th>Next run</th><th>Status</th><th aria-label="Actions" />
    </tr></thead>
    <tbody>{rows.map(row => {
      const zone = row.expression.timezone ?? "UTC";
      const owner = row.task?.managedBy;
      return <tr key={row.key}>
        <th scope="row">
          {row.title}
          <small>
            <Link prefetch={false} className="result-link" href={teamLink(team, "members", { agent: row.agent.id })}>
              {labels.get(row.agent.id)}
            </Link>
            {owner && owner !== row.agent.name && " · Managed by " + owner}
          </small>
          {row.destination && <small>Delivery · {row.destination}</small>}
        </th>
        <td data-next>
          {row.next != null && <RunTime at={row.next} zone={zone} />}
          <small>{timing(row.expression)} · {zone}</small>
        </td>
        <td data-status><span data-state={row.state}>{row.state}</span></td>
        <td data-actions>
          {row.task ? <div className={styles.controls}>
            {!detail && <Link className="result-link" prefetch={false} aria-label={"Run history for " + row.title}
              href={scopedPath("/schedules", team, { agent: row.agent.id, job: row.task.scheduleId })}>History</Link>}
            <Actions title={row.title} agent={row.agent} task={row.task} />
          </div> : (row.agent.dashboardChat || row.agent.conversation) &&
            <Link className={styles.manage} href={teamLink(team, "chats", { agent: row.agent.id })}>Ask in chat</Link>}
        </td>
      </tr>;
    })}</tbody>
  </table>;
}

function History({ history, team, labels }: ListScope & { history: { run: ScheduleRun; agent: Definition }[] }) {
  return <table className={styles.table} aria-label="Recent scheduled runs">
    <thead><tr><th>Task</th><th>Agent</th><th>Scheduled for</th><th>Started</th><th>Duration</th><th>Status</th></tr></thead>
    <tbody>{history.map(({ agent, run }) => (
      <tr key={JSON.stringify([agent.id, run.workspace, run.id])}>
        <th scope="row">
          <Link className="result-link" prefetch={false} href={scopedPath("/schedules", team, { agent: agent.id, occurrence: run.id })}>
            {run.name}
          </Link>
          <small>{run.timezone}</small>
          {run.managedBy && <small>{run.managedBy === agent.name ? "Managed by agent" : "Managed by " + run.managedBy}</small>}
          {run.destination && <small>Delivery · {run.destination}</small>}
        </th>
        <td>{labels.get(agent.id)}</td>
        <td data-due data-empty={run.scheduledAt == null || undefined}><RunTime at={run.scheduledAt} zone={run.timezone} /></td>
        <td data-ran={run.startedAt ? "Started" : "Recorded"}><RunTime at={run.startedAt ?? run.ranAt} zone={run.timezone} />
          {!run.startedAt && <small>Recorded</small>}
        </td>
        <td data-duration data-empty={run.durationMs == null || undefined}>{run.durationMs == null ? "—" : duration(run.durationMs)}</td>
        <td data-status>
          <Link className={styles.issueButton} data-state={run.outcome} prefetch={false}
            href={scopedPath("/schedules", team, { agent: agent.id, occurrence: run.id })}>
            {run.outcome}{!!run.issues?.length && " · " + run.issues.length + (run.issues.length === 1 ? " issue" : " issues")}
          </Link>
        </td>
      </tr>
    ))}</tbody>
  </table>;
}

export function ScheduledTasks({ agents, team = "" }: { agents: Definition[]; team?: string }) {
  const params = useSearchParams();
  const labels = agentLabels(agents);
  const filter = params?.get("agent") || (!team && agents.length === 1 ? agents[0].id : "");
  const occurrence = params?.get("occurrence");
  const job = params?.get("job");
  const past = params?.get("view") === "history" || !!occurrence;
  const detail = !!(job || occurrence);
  const states = past ? ["failed", "completed", "dispatched", "running", "waiting", "cancelled", "refused", "ignored", "unavailable"]
    : ["active", "paused", "blocked"];
  const status = states.find(s => s === params?.get("status")) ?? "";
  const visible = filter ? agents.filter(agent => agent.id === filter) : detail || !team ? [] : agents;
  const sources = scheduleSources(visible);
  const query = useInfiniteQuery({
    queryKey: ["schedules", filter, sources],
    initialPageParam: sources,
    enabled: !!sources.length,
    refetchInterval: 60_000,
    queryFn: ({ pageParam, signal }) => scheduleBatch(pageParam, async source => {
      if (source.kind === "checks") {
        const result = await api<AgentStatus>("catalog/" + encodeURIComponent(source.agent) + "/status", { signal });
        return { data: [], checks: result.schedules, history: result.scheduleHistory };
      }
      return request<Page>(source.agent, {
        action: "list", cursor: source.cursor, workspace: source.kind === "workspace",
      }, signal);
    }),
    getNextPageParam: page => page.next,
  });
  const pages = query.data?.pages.flatMap(page => page.batch) ?? [];
  const groups = visible.map(agent => scheduleGroup(agent, pages));
  const jobs = groups.flatMap(group => group.rows);
  const matches = job ? jobs.filter(row => row.task?.scheduleId === job) : [];
  const rows = job ? matches : jobs.filter(row => row.state !== "completed" && (!status || status === row.state))
    .sort((a, b) => (a.next ?? Infinity) - (b.next ?? Infinity));
  const history = groups.flatMap(({ agent, history }) => history.map(run => ({ agent, run })))
    .filter(({ run }) => occurrence ? run.id === occurrence : job ?
      matches.length === 1 && run.scheduleId === job && !!run.workspace === !!matches[0].task?.workspace :
      !status || run.outcome === status)
    .sort((a, b) => b.run.ranAt - a.run.ranAt);
  const related = history.length === 1 && history[0].run.scheduleId
    ? jobs.filter(row => row.task?.scheduleId === history[0].run.scheduleId &&
      !!row.task?.workspace === !!history[0].run.workspace) : [];

  const looking = !!query.hasNextPage && ((!!job && !rows.length) || (!!occurrence &&
    (!history.length || (!!history[0].run.scheduleId && !related.length))));
  const { fetchNextPage, isFetching, isError } = query;
  useEffect(() => {
    if (looking && !isFetching && !isError) void fetchNextPage();
  }, [looking, isFetching, isError, fetchNextPage]);
  function filterBy(agent: string, history: boolean, value = "") {
    window.history.replaceState(null, "", scheduleListHref(team, filter, history, agent, value));
  }
  const pending = (sources.length > 0 && query.isPending) || looking;
  const empty = !pending && !isError && !groups.some(group => group.failed);
  return <section className={styles.global} aria-label="Scheduled tasks">
    <div className={styles.heading}>
      <h1>Schedules</h1>
      {detail ? <Link href={scheduleListHref(team, filter, past)}
        className="result-link">{past ? "Past runs" : "All schedules"}</Link>
        : <ScheduleInChat agents={visible} team={team} labels={labels} />}
    </div>
    {!detail && !!agents.length && <ActivityControls label="Schedule view" names={labels} fixedAgent={!team}
      agent={filter} status={status} statuses={states} change={(agent, status) => filterBy(agent, past, status)}>
      <button type="button" aria-pressed={!past} onClick={() => filterBy(filter, false)}>Planned</button>
      <button type="button" aria-pressed={past} onClick={() => filterBy(filter, true)}>Past runs</button>
    </ActivityControls>}
    {groups.map(({ agent, failed }) => <Fragment key={agent.id}>
      {agent.scheduling?.state === "setup_required" && <p role="status">{agent.name} · {agent.scheduling.message || "Setup required for scheduled tasks."}</p>}
      {failed && <p role="alert">Some schedules for {labels.get(agent.id)} are unavailable.{" "}
        <button className="retry" onClick={() => void query.refetch()}>Retry</button>
      </p>}
    </Fragment>)}
    {isError && <p role="alert">Couldn’t load schedules. <button className="retry" onClick={() => void query.refetch()}>Retry</button></p>}
    {pending && <p role="status">Loading schedules…</p>}
    {empty && (!visible.length || (occurrence && history.length !== 1) || (job && rows.length !== 1))
      ? <p className={styles.empty}>{detail ? "Schedule or run unavailable." : filter ? "This agent is unavailable." : "No agents in this scope offer scheduling."}</p>
      : occurrence ? history.length === 1 && <ScheduleDetails {...history[0]} team={team} row={related.length === 1 ? related[0] : undefined} />
      : <>
        {(!past || job) && !!rows.length && <Tasks rows={rows} labels={labels} team={team} detail={detail} />}
        {job && !!rows.length && <h2>Run history</h2>}
        {(past || job) && !!history.length && <History history={history} labels={labels} team={team} />}
        {empty && !(past || job ? history.length : rows.length) && <p className={styles.empty}>
          {status || query.hasNextPage ? "No matches in the loaded schedules." :
            past || job ? "No scheduled runs recorded yet." : "No current schedules."}
        </p>}
      </>}
    {query.hasNextPage && !looking && !occurrence && <Button className={styles.more}
      disabled={isFetching} onClick={() => void fetchNextPage()}>
      {query.isFetchingNextPage ? "Loading…" : "Load more"}
    </Button>}
  </section>;
}
