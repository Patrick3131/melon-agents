"use client";
import { Fragment, useEffect, useState } from "react";
import { useInfiniteQuery, useMutation, useQueries, useQueryClient } from "@tanstack/react-query";
import type { ScheduleRecord } from "eve/schedules";
import { api } from "../../lib/api";
import { Button } from "../ui/button";
import { useSearchParams } from "next/navigation";
import { collectionLink } from "../../lib/collections";
import { agentLabels, canChat } from "../../lib/directory";
import { humanize, duration } from "../../lib/activity";
import { resultsPath } from "../chat/result-item";
import type { ResultTable, AgentStatus, Definition, ScheduleRun } from "@melon/agent-contract";
import Link from "next/link";

import { repeatOptions, simpleCron, scheduleLabel, scheduleSources, scheduleBatch, scheduleGroup, attributedOutputs, type Task, type ScheduleRow } from "../../lib/schedules";
import { definitionHref } from "../../lib/utils";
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

function Outputs({ agent, run }: { agent: Definition; run: ScheduleRun }) {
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
      gcTime: 0,
    })),
  });
  const outputs = run.outputs ?? queries.flatMap(query => query.error ? [] : query.data ?? []);
  return <>
    {queries.some(query => query.isPending) && <small role="status">Loading linked records…</small>}
    {queries.some(query => query.error) && <small role="status">Some records are unavailable.</small>}
    {outputs.map(({ resource, record }) => {
      const href = collectionLink([agent], agent.id, resource, record);
      const name = agent.resources?.find(item => item.id === resource)?.name;
      return href && <Link prefetch={false} key={href} className="result-link" href={href}>
        {name} · {record}
      </Link>;
    })}
  </>;
}

function scheduleLink(agent: string, params: { job: string } | { occurrence: string } | { view: string }) {
  return "/schedules?" + new URLSearchParams({ agent, ...params });
}

function ScheduleDetails({ agent, run, row }: { agent: Definition; run: ScheduleRun; row?: ScheduleRow }) {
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
      {row?.task && <Link className="result-link" href={scheduleLink(agent.id, { job: row.task.scheduleId })}>View schedule</Link>}
      {run.conversationId && <Link prefetch={false} className="result-link"
        href={"/s/" + encodeURIComponent(run.conversationId) + (run.turnId ? "#turn-" + encodeURIComponent(run.turnId) : "")}>
        {run.turnId ? "Open source turn" : "Open conversation"}
      </Link>}
      {run.externalUrl && /^https?:\/\//i.test(run.externalUrl) &&
        <a className="result-link" href={run.externalUrl} target="_blank" rel="noreferrer">Open source ↗</a>}
      <Outputs agent={agent} run={run} />
    </div>
  </section>;
}

function Tasks({ rows }: { rows: ScheduleRow[] }) {
  return <table className={styles.table} aria-label="Schedules">
    <thead><tr>
      <th>Task</th><th>Agent</th><th>Timing</th><th>Next run</th><th>Status</th><th aria-label="Actions" />
    </tr></thead>
    <tbody>{rows.map(row => {
      const zone = row.expression.timezone ?? "UTC";
      return <tr key={row.key}>
        <th scope="row">
          {row.task ? <Link className="result-link" prefetch={false} href={scheduleLink(row.agent.id, { job: row.task.scheduleId })}>
            {row.title}
          </Link> : row.title}
          {row.task?.managedBy && <small>{row.task.managedBy === row.agent.name ? "Managed by agent" : "Managed by " + row.task.managedBy}</small>}
          {row.destination && <small>Delivery · {row.destination}</small>}
        </th>
        <td><Link prefetch={false} className="result-link" href={definitionHref(row.agent.id)}>{row.agent.name}</Link></td>
        <td>{timing(row.expression)}<small>{zone}</small></td>
        <td data-next><RunTime at={row.next ?? undefined} zone={zone} /></td>
        <td data-status><span data-state={row.state}>{row.state}</span></td>
        <td data-actions>
          {row.task ? <Actions title={row.title} agent={row.agent} task={row.task} /> :
            (row.agent.dashboardChat || row.agent.conversation) &&
              <Link className={styles.manage} href={"/chat/" + encodeURIComponent(row.agent.id)}>Ask in chat</Link>}
        </td>
      </tr>;
    })}</tbody>
  </table>;
}

function History({ history }: { history: { run: ScheduleRun; agent: Definition }[] }) {
  return <table className={styles.table} aria-label="Recent scheduled runs">
    <thead><tr><th>Task</th><th>Agent</th><th>Scheduled for</th><th>Started</th><th>Duration</th><th>Status</th></tr></thead>
    <tbody>{history.map(({ agent, run }) => (
      <tr key={JSON.stringify([agent.id, run.workspace, run.id])}>
        <th scope="row">
          <Link className="result-link" prefetch={false} href={scheduleLink(agent.id, { occurrence: run.id })}>
            {run.name}
          </Link>
          <small>{run.timezone}</small>
          {run.managedBy && <small>{run.managedBy === agent.name ? "Managed by agent" : "Managed by " + run.managedBy}</small>}
          {run.destination && <small>Delivery · {run.destination}</small>}
        </th>
        <td>{agent.name}</td>
        <td data-due data-empty={run.scheduledAt == null || undefined}><RunTime at={run.scheduledAt} zone={run.timezone} /></td>
        <td data-ran={run.startedAt ? "Started" : "Recorded"}><RunTime at={run.startedAt ?? run.ranAt} zone={run.timezone} />
          {!run.startedAt && <small>Recorded</small>}
        </td>
        <td data-duration data-empty={run.durationMs == null || undefined}>{run.durationMs == null ? "—" : duration(run.durationMs)}</td>
        <td data-status>
          <Link className={styles.issueButton} data-state={run.outcome} prefetch={false}
            href={scheduleLink(agent.id, { occurrence: run.id })}>
            {run.outcome}{!!run.issues?.length && " · " + run.issues.length + (run.issues.length === 1 ? " issue" : " issues")}
          </Link>
        </td>
      </tr>
    ))}</tbody>
  </table>;
}

export function ScheduledTasks({ agents }: { agents: Definition[]; global?: boolean }) {
  const params = useSearchParams();
  const labels = agentLabels(agents);
  const filter = params?.get("agent") || "";
  const status = params?.get("status") || "";
  const occurrence = params?.get("occurrence");
  const job = params?.get("job");
  const past = params?.get("view") === "history" || !!occurrence;
  const detail = !!(job || occurrence);
  const visible = filter ? agents.filter(agent => agent.id === filter) : detail ? [] : agents;
  const sources = scheduleSources(visible);
  const query = useInfiniteQuery({
    queryKey: ["schedules", filter, sources],
    initialPageParam: sources,
    enabled: !!sources.length,
    staleTime: 0,
    gcTime: 0,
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
    const next = new URLSearchParams();
    if (agent) next.set("agent", agent);
    if (history) next.set("view", "history");
    if (value) next.set("status", value);
    window.history.replaceState(null, "", "/schedules" + (next.size ? "?" + next : ""));
  }
  const pending = (sources.length > 0 && query.isPending) || looking;
  const empty = !pending && !isError && !groups.some(group => group.failed);
  const states = past ? ["failed", "completed", "dispatched", "running", "waiting", "cancelled", "refused", "ignored", "unavailable"]
    : ["active", "paused", "blocked"];
  return <section className={styles.global} aria-label="Scheduled tasks">
    <div className={styles.heading}>
      <h1>Schedules</h1>
      {detail ? <Link href={filter ? scheduleLink(filter, { view: past ? "history" : "current" }) : "/schedules"}
        className="result-link">{past ? "Run history" : "Agent schedules"}</Link> : <>
        <div className={styles.switcher} role="group" aria-label="Schedule view">
          <button type="button" aria-pressed={!past} onClick={() => filterBy(filter, false)}>Current</button>
          <button type="button" aria-pressed={past} onClick={() => filterBy(filter, true)}>History</button>
        </div>
        <div className={styles.filters}>
          {(agents.length > 1 || filter) && <select aria-label="Filter by agent" value={filter}
            onChange={event => filterBy(event.target.value, past, status)}>
            <option value="">All agents</option>
            {filter && !visible.length && <option value={filter}>Unavailable</option>}
            {agents.map(agent => <option key={agent.id} value={agent.id}>{labels.get(agent.id)}</option>)}
          </select>}
          <select aria-label="Filter by status" value={status} onChange={event => filterBy(filter, past, event.target.value)}>
            <option value="">All statuses</option>
            {states.map(state => <option key={state} value={state}>{humanize(state)}</option>)}
          </select>
        </div>
      </>}
    </div>
    {groups.map(({ agent, failed }) => <Fragment key={agent.id}>
      {agent.scheduling?.state === "setup_required" && <p role="status">{agent.name} · {agent.scheduling.message || "Setup required for scheduled tasks."}</p>}
      {failed && <p role="alert">Some schedules for {labels.get(agent.id)} are unavailable.{" "}
        <button className="retry" onClick={() => void query.refetch()}>Retry</button>
      </p>}
    </Fragment>)}
    {isError && <p role="alert">Couldn’t load schedules. <button className="retry" onClick={() => void query.refetch()}>Retry</button></p>}
    {pending && <p role="status">Loading schedules…</p>}
    {empty && (!visible.length || (occurrence && history.length !== 1) || (job && rows.length !== 1))
      ? <p className={styles.empty}>{detail ? "Schedule or run unavailable." : "Schedules unavailable."}</p>
      : occurrence ? history.length === 1 && <ScheduleDetails {...history[0]} row={related.length === 1 ? related[0] : undefined} />
      : <>
        {(!past || job) && !!rows.length && <Tasks rows={rows} />}
        {job && !!rows.length && <h2>Run history</h2>}
        {(past || job) && !!history.length && <History history={history} />}
        {empty && !(past || job ? history.length : rows.length) && <p className={styles.empty}>
          {status || query.hasNextPage ? "No matches in the loaded schedules." :
            past || job ? "No scheduled runs recorded yet." : "No current schedules."}
          {!past && !job && !status && !query.hasNextPage && visible.length === 1 && canChat(visible[0]) &&
            visible[0].scheduling?.state === "ready" && <>{" "}<Link className="result-link"
              href={"/chat/" + encodeURIComponent(visible[0].id)}>Schedule in chat</Link></>}
        </p>}
      </>}
    {query.hasNextPage && !looking && !occurrence && <Button className={styles.more}
      disabled={isFetching} onClick={() => void fetchNextPage()}>
      {query.isFetchingNextPage ? "Loading…" : "Load more"}
    </Button>}
  </section>;
}
