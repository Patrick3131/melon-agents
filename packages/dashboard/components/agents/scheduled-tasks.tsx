import { Fragment, useEffect, useState } from "react";
import { useMutation, useQueries, useQueryClient } from "@tanstack/react-query";
import type { ScheduleRecord } from "eve/schedules";
import { api } from "../../lib/api";
import { Button } from "../ui/button";
import { useChatRead } from "../chat/chat-queries";
import { resultsPath } from "../chat/result-item";
import type { ResultTable, AgentStatus, Definition, ScheduleRun } from "@melon/agent-contract";
import Link from "next/link";
import { Ellipsis, MessageSquare } from "lucide-react";
import { repeatOptions, simpleCron, scheduleLabel, scheduleHistory, scheduleRows, type Task, type ScheduleRow } from "../../lib/schedules";
import { definitionHref } from "../../lib/utils";
import { Dialog, DialogContent, DialogTitle, DialogDescription, DialogTrigger } from "../ui/dialog";
import styles from "./scheduled-tasks.module.css";

function RunFindings({ agent, run }: { agent: Definition; run: ScheduleRun }) {
  const resource = agent.resources?.find(r => r.highlights);
  const { data } = useChatRead<ResultTable[]>(
    resource ? ["results", agent.id, resource.id] : ["results", agent.id], resultsPath(agent.id, resource?.id),
    { staleTime: 30000, enabled: !agent.resources || !!resource },
  );
  const items = data?.flatMap(table => table.items?.filter(item =>
    item.contributors.some(c => c.conversationId === run.conversationId && (!run.turnId || c.turnId === run.turnId))
  ) ?? []);
  return items?.map(item => <Link className="result-link" key={item.id}
    href={definitionHref(agent.id) + "#workspace/results/" + encodeURIComponent(item.id)}>View finding · {item.title}</Link>);
}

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

async function listTasks(agent: Definition, signal: AbortSignal) {
  const tasks: Task[] = [];
  const history: ScheduleRun[] = [];
  const jobs = agent.workspaceSchedules;
  const collections = jobs ? (jobs.ownerReminders ? [true, false] : [true]) : [false];
  for (const workspace of collections) {
    const info = workspace ? { workspace, managedBy: agent.name, destination: jobs?.audience } :
      jobs ? { managedBy: "Owner", destination: "Private reminder" } : {};
    let cursor: string | undefined;
    do {
      const page: Page = await request<Page>(agent.id, { action: "list", cursor, workspace }, signal);
      tasks.push(...page.data.map(task => ({ ...task, ...info })));
      history.push(...(page.history ?? []).map(run => ({ ...run, ...info })));
      cursor = page.cursor ?? undefined;
    } while (cursor);
  }
  return { tasks, history: scheduleHistory(tasks, history) };
}

function Actions({ task, title, agent }: Pick<ScheduleRow, "title" | "agent"> & { task: Task }) {
  const client = useQueryClient();
  const [open, show] = useState(false);
  const [editing, edit] = useState(false);
  const change = useMutation({
    mutationFn: (action: Omit<Action, "name" | "scheduleId">) => request(agent.id, { ...action, name: task.name, scheduleId: task.scheduleId, workspace: task.workspace }),
    onSuccess: async () => {
      show(false);
      await client.invalidateQueries({ queryKey: ["schedules", agent.id] });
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
      <DialogTrigger className="icon" disabled={change.isPending} aria-label={["Manage " + title, task.managedBy, task.destination].filter(Boolean).join(" · ")}>
        <Ellipsis size={18} />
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

function RunStatus({ run, agent }: { run: ScheduleRun; agent: string }) {
  const { issues } = run;
  if (!issues?.length) return <span data-state={run.outcome}>{run.outcome}</span>;
  const count = issues.length + (issues.length === 1 ? " issue" : " issues");
  return (
    <Dialog>
      <DialogTrigger className={styles.issueButton} data-state="blocked" aria-label={count + " for " + run.name}>
        {count}
      </DialogTrigger>
      <DialogContent>
        <DialogTitle>{run.name} · {count}</DialogTitle>
        <DialogDescription>
          {agent} · <RunTime at={run.ranAt} zone={run.timezone} /> · {run.timezone}
        </DialogDescription>
        <ol className={styles.issues}>
          {issues.map(({ message, source }, index) => (
            <li key={index}>
              {message}
              {source && /^https?:\/\//i.test(source.href) && (
                <a className="result-link" href={source.href} target="_blank" rel="noopener noreferrer">
                  {source.label} ↗
                </a>
              )}
            </li>
          ))}
        </ol>
      </DialogContent>
    </Dialog>
  );
}

export function ScheduledTasks({
  agents,
  global = false,
  inChat = false,
  conversationId,
}: {
  agents: Definition[];
  global?: boolean;
  inChat?: boolean;
  conversationId?: string;
}) {
  const [past, showPast] = useState(false);
  useEffect(() => {
    if (!global) return;
    const sync = () => showPast(location.hash === "#history");
    sync();
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, [global]);
  function selectHistory(value: boolean) {
    showPast(value);
    if (global) window.history.replaceState(window.history.state, "", location.pathname + location.search + (value ? "#history" : ""));
  }
  const [filter, select] = useState("");
  const selected = agents.find((agent) => agent.id === filter);
  const visible = selected ? [selected] : agents;
  const options = { staleTime: 0, refetchInterval: 60000 };
  const tasks = useQueries({
    queries: visible.map(agent => ({
      enabled: agent.scheduling?.state === "ready",
      ...options,
      queryKey: ["schedules", agent.id],
      queryFn: ({ signal }: { signal: AbortSignal }) => listTasks(agent, signal),
    })),
  });
  const checks = useQueries({
    queries: visible.map(({ id, hasStatus }) => ({
      ...options,
      enabled: !!hasStatus,
      queryKey: ["status", id],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        api<AgentStatus>("catalog/" + encodeURIComponent(id) + "/status", { signal }),
    })),
  });
  const groups = visible.map((agent, i) => {
    const reports = agent.scheduling?.state === "ready" ? tasks[i] : undefined;
    const status = agent.hasStatus ? checks[i] : undefined;
    const sources = [reports, status];
    return {
      agent,
      pending: sources.some(source => source?.isPending),
      failed: sources.filter(source => source?.error),
      rows: scheduleRows(agent, reports?.data?.tasks ?? [], status?.data?.schedules),
      history: [...(reports?.data?.history ?? []), ...(status?.data?.scheduleHistory ?? [])],
    };
  });
  const rows = groups.flatMap(group => group.rows).filter(row => row.state !== "completed");
  const history = groups.flatMap(({ agent, history }) => history.map(run => ({ agent, run })))
    .sort((a, b) => b.run.ranAt - a.run.ranAt);
  const pending = groups.some(group => group.pending);
  const empty = !rows.length && !pending && groups.every(group => !group.failed.length && group.agent.scheduling?.state !== "setup_required");
  const chat = (id: string) =>
    inChat ? "#conversation" : "/chat/" + encodeURIComponent(id) + "#conversation";
  return (
    <section className={global ? styles.global : styles.scoped} aria-label="Scheduled tasks">
      {global && (
        <div className="title">
          <h1>Schedules</h1>
          {agents.length > 1 && (
            <select
              aria-label="Filter by agent"
              value={selected?.id ?? ""}
              onChange={(event) => select(event.target.value)}
            >
              <option value="">All agents</option>
              {agents.map((agent) => (
                <option key={agent.id} value={agent.id}>
                  {agent.name}
                </option>
              ))}
            </select>
          )}
        </div>
      )}
      {!!agents.length && (
        <div className={styles.switcher} role="group" aria-label="Schedule view">
          <button type="button" aria-pressed={!past} onClick={() => selectHistory(false)}>Current · {rows.length}</button>
          <button type="button" aria-pressed={past} onClick={() => selectHistory(true)}>History · {history.length}</button>
        </div>
      )}
      {groups.map(({ agent, failed }) => (
        <Fragment key={agent.id}>
          {agent.scheduling?.state === "setup_required" && <p role="status">{global && agent.name + " · "}{agent.scheduling.message || "Setup required for scheduled tasks."}</p>}
          {!!failed.length && <p role="alert">
            Some schedules for {agent.name} are unavailable.{" "}
            <button className="retry" onClick={() => failed.forEach(source => void source?.refetch())}>Retry</button>
          </p>}
        </Fragment>
      ))}
      {pending && <p role="status">Loading schedules…</p>}
      {past && !!agents.length && (
        history.length ? (
          <table className={styles.table} aria-label="Recent scheduled runs">
            <thead>
              <tr><th>Task</th>{global && <th>Agent</th>}<th>Scheduled for</th><th>Started</th><th>Duration</th><th>Status</th></tr>
            </thead>
            <tbody>
              {history.map(({ agent, run }) => (
                <tr key={JSON.stringify([agent.id, run.id])}>
                  <th scope="row">
                    {run.name}<small>{run.timezone}</small>
                    {run.managedBy && <small>Managed by {run.managedBy} · {run.destination}</small>}
                    {run.workspace && run.conversationId && agent.hasResults && <RunFindings agent={agent} run={run} />}
                    {run.conversationId && <a className="result-link" href={
                      (run.conversationId === conversationId ? "" : "/s/" + encodeURIComponent(run.conversationId)) +
                      (run.turnId ? "#turn-" + encodeURIComponent(run.turnId) : "#conversation")
                    }>Open conversation</a>}
                    {run.externalUrl && <a className="result-link" href={run.externalUrl} target="_blank" rel="noreferrer">Open in Slack ↗</a>}
                  </th>
                  {global && <td>{agent.name}</td>}
                  <td data-due><RunTime at={run.scheduledAt} zone={run.timezone} /></td>
                  <td data-ran>{run.startedAt ? <RunTime at={run.startedAt} zone={run.timezone} /> :
                    <><RunTime at={run.ranAt} zone={run.timezone} /><small>Recorded</small></>}</td>
                  <td data-duration>{run.durationMs == null ? "—" : (run.durationMs < 60000 ? Math.ceil(run.durationMs / 1000) + "s" :
                    Math.floor(run.durationMs / 60000) + "m " + Math.floor(run.durationMs / 1000 % 60) + "s")}</td>
                  <td data-status>
                    <RunStatus run={run} agent={agent.name} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : !pending && groups.every(group => !group.failed.length) && (
          <p className={styles.empty}>No scheduled runs recorded yet.</p>
        )
      )}
      {!agents.length ? (
        <p className={styles.empty}>Schedules are unavailable in this workspace.</p>
      ) : (
        !past && empty && (
          <div className={styles.empty}>
            <strong>No current schedules</strong>
            <p>
              Ask an agent in{" "}
              <a className="result-link" href={visible.length === 1 ? chat(visible[0].id) : "/chat"}>
                chat
              </a>{" "}
              to schedule a task.
            </p>
          </div>
        )
      )}
      {!past && !!rows.length && (
        <table className={styles.table}>
          <thead>
            <tr>
              <th>Task</th>
              {global && <th>Agent</th>}
              <th>Schedule</th>
              <th>Next run</th>
              <th>Status</th>
              <th aria-label="Actions" />
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const zone = row.expression.timezone ?? "UTC";
              return (
                <tr key={row.key}>
                  <th scope="row">{row.title}
                    {row.task?.managedBy && <small>Managed by {row.task.managedBy} · {row.task.destination}</small>}
                  </th>
                  {global && (
                    <td>
                      <Link className="result-link" href={definitionHref(row.agent.id) + "#schedules"}>
                        {row.agent.name}
                      </Link>
                    </td>
                  )}
                  <td>
                    {timing(row.expression)}
                    <small>{zone}</small>
                  </td>
                  <td data-next>
                    {row.next != null ? (
                      <time dateTime={new Date(row.next).toISOString()}>
                        {new Intl.DateTimeFormat("en-GB", {
                          day: "numeric",
                          month: "short",
                          hour: "2-digit",
                          minute: "2-digit",
                          timeZone: zone,
                        }).format(row.next)}
                      </time>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td data-status>
                    <span data-state={row.state}>{row.state}</span>
                  </td>
                  <td data-actions>
                    {row.task ? (
                      <Actions title={row.title} agent={row.agent} task={row.task} />
                    ) : (
                      <a
                        className="icon"
                        title="Manage in chat"
                        aria-label={"Manage " + row.title + " in chat"}
                        href={chat(row.agent.id)}
                      >
                        <MessageSquare size={16} />
                      </a>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </section>
  );
}
