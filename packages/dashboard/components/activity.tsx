import { useMemo, useState, useEffect, type ReactNode } from "react";
import { CircleHelp, ChevronDown, ListFilter } from "lucide-react";
import type { Activity, Json, Run } from "@melon/agent-contract";
import { api } from "../lib/api";
import { data, duration, groupActivity, humanize, stepRows, totals, type Entry } from "../lib/activity";
import { RequestUsage } from "./request-usage";
import { CallContext, loadRunContext } from "./call-context";

function Help({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return <span className="inline-help">
    <button type="button" aria-label="About progress" aria-expanded={open} onClick={() => setOpen(!open)}
      onBlur={() => setOpen(false)} onKeyDown={e => { if (e.key === "Escape") setOpen(false); }}>
      <CircleHelp size={15}/>
    </button>
    {open && <span role="status">{children}</span>}
  </span>;
}

export function Progress({ run }: { run: Run }) {
  const p = run.progress;
  const total = p?.total ?? run.total;
  const done = p ? p.completed + p.failed : run.done;
  const live = run.status === "running" || run.status === "queued";
  const remaining = Math.max(0, total - done - (p?.running ?? 0));
  return <div className="progress-info">
    <small>Progress</small> <Help>{p?.help ?? "Finished work items out of the total scheduled for this run."}</Help>
    {p?.discovering ? <b>{live ? "Discovering items…" : "Discovery incomplete"}</b> :
      !total ? <b>No {p?.unit ?? "items"}</b> : <>
        <b>{Math.floor(100 * done / total)}% · {done} of {total} {p?.unit ?? "items"} finished</b>
        <progress value={done} max={total} aria-label="Run progress" />
        {p && <small>{p.completed} completed · {p.running} running · {p.failed} failed · {remaining} {live ? "queued" : "unfinished"}</small>}
      </>}
  </div>;
}

function counted(n: number, label: string) {
  return n + " " + label + (n === 1 ? "" : "s");
}

function Code({ value }: { value: unknown }) {
  return value == null ? <p className="muted">No data recorded.</p> : <pre>{JSON.stringify(value, null, 2)}</pre>;
}

function Detail({ event, path, render }: {event: Activity; path?: string; render: (d: Record<string, Json>) => ReactNode}) {
  const [detail, setDetail] = useState<Json>();
  const [error, setError] = useState(false);
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    api<Json>(path + "/event?id=" + encodeURIComponent(event.id), { signal: controller.signal }).then(setDetail)
      .catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [path, event.id]);
  if (error) return <p role="alert">Couldn’t load details. Reopen to retry.</p>;
  if (path && detail === undefined) return <p>Loading…</p>;
  return render(path ? data({ ...event, data: detail }) : data(event));
}

function Inspector({ entry, items, runId, path, label }: {
  entry: Entry; items: Activity[]; runId: string; path?: string; label: string;
}) {
  const [tab, select] = useState("Overview");
  const [history, setHistory] = useState(false);
  const last = entry.events.at(-1)!;
  const d = Object.assign({}, ...entry.events.map(data)) as Record<string, Json>;
  const initial = !d.attempt && d.observationId && items.find(e => e.parent === last.parent &&
    e.time >= last.time && data(e).kind === "model-start" && data(e).step === 1);
  const attemptId = d.attempt || (initial && data(initial).attempt);
  const attempt = attemptId ? items.filter(e => data(e).attempt === attemptId) : [];
  const step = initial ? 1 : Number(d.step) + (entry.tool ? 1 : 0);
  const next = d.nextRequest ? items.find(e => e.id === d.nextRequest + "-end") :
    attempt.find(e => data(e).kind === "model-usage" && data(e).step === step);
  const requests = attempt.filter(e => data(e).kind === "model-start" && Number(data(e).step) <= step)
    .sort((a,b) => Number(data(a).step) - Number(data(b).step));
  const target = requests.find(e => data(e).step === step);
  const task = last.parent === "run" || last.parent === "audit" ? items.filter(e => e.parent === last.id) : [];
  const usage = totals(task);
  const first = entry.events[0];
  const elapsed = Number(d.durationMs ?? (Date.parse(last.time) - Date.parse(first.time)));
  const input = entry.events.find(e => data(e).input != null || data(e).kind === "model-start");
  const output = entry.events.find(e => ["tool-end","model-usage"].includes(String(data(e).kind))) ?? last;
  const tabs = entry.tool || requests.length ? ["Overview", "Input", "Output", "Context", "Raw"] : ["Overview","Raw"];
  return <article>
    <small className="trace-label" title={label}>{label}</small>
    <h3>{entry.title}</h3>
    <small>{humanize(entry.status)} · {new Date(first.time).toLocaleTimeString()}{elapsed > 0 && " · " + duration(elapsed)}</small>
    <div className="tabs">{tabs.map(name => <button key={name} onClick={() => select(name)} aria-pressed={tab === name}>{name}</button>)}</div>
    <div key={tab} className="trace-content" role="region" aria-label={entry.title + " · " + tab} tabIndex={0}>
      {tab === "Overview" && <>
        {d.error || d.errorType ? <p role="alert">{String(d.error ?? d.errorType)}</p> : null}
        {d.title ? <p>{String(d.title)}</p> : null}
        {d.statusCode ? <p>HTTP {String(d.statusCode)}</p> : null}
        {d.finalUrl || d.url ? <p>{String(d.finalUrl ?? d.url)}</p> : null}
        {d.reused === true && <p>Reused a page observation from this run.</p>}
        {d.finalRequest === true && <p>Final request reserved for the verdict.</p>}
        {d.model ? <p>{String(d.model)}</p> : null}
        {entry.status === "running" && <p className="muted">{entry.tool ? "Waiting for the tool result…" : "Waiting for the model response…"}</p>}
        {typeof d.consumed === "number" && <p>Assessment budget used before this step · {d.consumed.toLocaleString()} tokens</p>}
        {next && <RequestUsage counts={data(next)} title={entry.tool ? "Next model request · tokens" : "Request usage"}/>}
        {entry.tool && !next && <p className="muted">No subsequent request usage recorded.</p>}
        {task.length > 0 ? <>
          <p>{counted(usage.steps, "recorded model step")} · {counted(task.filter(e => data(e).observationId && !data(e).kind).length, "observation")}</p>
          {usage.steps > 0 && <RequestUsage counts={usage} title="Task usage"/>}
          <p className="muted">Open Raw for the saved input and result.</p>
        </> : d.kind === "finish" ? <p>The report is available in Overview.</p> :
          !entry.tool && !requests.length && <Code value={d}/>}
      </>}
      {tab === "Input" && (input ? <Detail event={input} path={path} render={v => <Code value={v.input ?? v.addedMessages}/>}/> : <Code value={d.inputPreview}/>)}
      {tab === "Output" && <Detail event={output} path={path} render={v => <><small>Recorded preview · long values may be shortened</small>
        <Code value={v.resultPreview ?? v.output ?? v.error ?? v.errorType ?? (Array.isArray(v.submitted) && v.submitted.length ? v.submitted : v.tools)}/></>}/>}
      {tab === "Context" && ("nextRequest" in d && typeof d.callId === "string" ?
        <CallContext load={() => loadRunContext(runId, String(d.callId))}/> : <>
        {!target && <p>No {entry.tool ? "subsequent " : ""}model request recorded.</p>}
        {target && <Detail key={target.id} event={target} path={path} render={v => {
          const messages = Array.isArray(v.addedMessages) ? v.addedMessages : [];
          const parts = messages.flatMap(m => m && typeof m === "object" && "content" in m && Array.isArray(m.content) ? m.content : []);
          const added = parts.filter(p => p && typeof p === "object" && "callId" in p && p.callId === d.callId && p.type === "tool-result");
          return <><strong>{initial ? "Initial evidence" : entry.tool ? "Added by this call" : "New messages"} · step {step}</strong>
            <Code value={entry.tool && d.callId ? added[0] : messages}/></>;
        }}/>}
        {requests.length > 0 && <details open={history} onToggle={e => setHistory(e.currentTarget.open)}><summary>Request history · {counted(requests.length, "step")}</summary>
          <small>Visible previews only. Long values may be shortened.</small>
          {history && requests.map(e => <Detail key={e.id} event={e} path={path} render={v => <><h4>Step {String(v.step)}</h4>
            <Code value={{ instructions: v.instructions, tools: v.tools, messages: v.addedMessages }}/></>}/>)}
        </details>}
      </>)}
      {tab === "Raw" && entry.events.map(e => <details key={e.id} open>
        <summary>{e.title} <small>· {new Date(e.time).toLocaleTimeString()}</small></summary>
        <Detail event={e} path={path} render={value => <Code value={{ ...e, data: value }}/>}/>
      </details>)}
    </div>
  </article>;
}

export function ActivityView({ items, live, runId, stream }: { items: Activity[]; live: boolean; runId: string; stream: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const [tools, setTools] = useState<string[]>([]);
  const [status, setStatus] = useState("");
  const [current, select] = useState("");
  const [limit, setLimit] = useState(20);
  const groups = useMemo(() => groupActivity(items, live), [items, live]);
  const usage = useMemo(() => totals(items), [items]);
  const calls = groups.flatMap(group => group.rows.filter(row => row.tool));
  const names = [...new Set(calls.map(c => c.tool))].sort();
  const filtered = groups.map(group => ({ ...group, rows: group.rows.filter(row =>
    (!tools.length || tools.includes(row.tool)) && (!status || row.status === status)) })).filter(g => g.rows.length);
  const selected = current && filtered.find(g => g.rows.some(r => r.id === current));
  const group = selected || (filtered.find(g => g.phaseKey !== "finish") ?? filtered[0]);
  const entry = group?.rows.find(r => r.id === current) ?? group?.rows.at(-1);
  // Keep preparation and reporting reachable on runs with hundreds of tasks.
  let taskCount = 0;
  const visible = filtered.filter(g => (g.phase && g.phaseKey !== "run") || ++taskCount <= limit);
  if (group && !visible.includes(group)) visible.push(group);
  const phases = Map.groupBy(visible, g => g.phase ? g.phaseKey : "run");
  function eventButton(r: Entry) {
    return <button key={r.id} className={"event" + (entry?.id === r.id ? " active" : "")}
      aria-pressed={entry?.id === r.id} data-status={r.status} onClick={() => select(r.id)}>
      <time dateTime={r.time}>{new Date(r.events[0].time).toLocaleTimeString()}</time>
      <span>{r.tool && !data(r.events[0]).attempt && data(r.events[0]).observationId ? "Automatic · " : ""}{r.title}{r.status !== "completed" && " · " + humanize(r.status)}</span>
    </button>;
  }
  const reset = () => { setTools([]); setStatus(""); select(""); };
  return <section className="run-activity">
    <div className="activity-summary">
      <strong>{live ? "Live activity" : "Recorded activity"}</strong>
      <span>{counted(usage.steps, "model step")}</span>
      <span>{counted(calls.length, "tool call")} · {calls.filter(c => c.status === "running").length} running · {calls.filter(c => c.status === "failed").length} failed</span>
      <button className="usage-toggle" title="Token and cache details" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        {usage.tokens?.toLocaleString() ?? "—"} tokens <ChevronDown size={13}/>
      </button>
      {usage.cost != null && <span>Est. ${usage.cost.toFixed(4)}</span>}
      {usage.pages > 0 && <span>{counted(usage.hits, "page request")} avoided</span>}
    </div>
    {expanded && <div className="usage-detail">
      <RequestUsage counts={usage} title="Reported model usage"/>
      <small>Cache rate is the share of input tokens served from the model cache. Page reuse counts identical inspections and repeated reads within this run. Estimates require configured model prices and complete usage.</small>
    </div>}
    <div className="trace-filters">
      <details onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.open = false; }}
        onKeyDown={e => { if (e.key === "Escape") { e.currentTarget.open = false; e.currentTarget.querySelector("summary")?.focus(); } }}>
        <summary><ListFilter size={14}/>Tools{tools.length ? " (" + tools.length + ")" : ""}<ChevronDown size={14}/></summary>
        <div>{!names.length && <small>No tools recorded</small>}
          {names.map(name => <label key={name}><input type="checkbox" checked={tools.includes(name)}
            onChange={e => setTools(e.target.checked ? [...tools, name] : tools.filter(t => t !== name))}/>
            {humanize(name)} <small>{calls.filter(c => c.tool === name).length}</small></label>)}
        </div>
      </details>
      <select aria-label="Activity status" value={status} onChange={e => setStatus(e.target.value)}>
        <option value="">All statuses</option><option value="running">Running</option><option value="failed">Failed</option>
        <option value="completed">Completed</option><option value="limit">Limit reached</option><option value="interrupted">Interrupted</option>
      </select>
      {(tools.length > 0 || status) && <button className="retry" onClick={reset}>Clear</button>}
      {current && live && <button className="retry" onClick={() => select("")}>Follow latest</button>}
    </div>
    <div className="trace">
      <div className="event-list" aria-label="Run activity">
        {(["prepare", "run", "finish"] as const).map(key => {
          const tasks = phases.get(key);
          if (!tasks) return null;
          return <section key={key}>
            {tasks[0].phase && key !== "finish" && <h4>{tasks[0].phase}</h4>}
            {tasks.map(g => g.phase && g.rows.length === 1 && g.phaseKey !== "run" ? eventButton(g.rows[0]) : <details className="activity-task" key={g.id} open={group === g || (tasks.length === 1 && !g.phase)}>
              <summary title={g.description || g.label}>
                {g.label.replace(/^https?:\/\/(www\.)?/, "")}
                <small>{[g.elapsed, g.usage.tokens != null && g.usage.tokens.toLocaleString() + " tokens",
                  g.usage.cost != null && "$" + g.usage.cost.toFixed(4),
                  g.rows.some(r => r.status === "failed") && "Includes failures"].filter(Boolean).join(" · ")}</small>
              </summary>
              {stepRows(g.rows).map(({ row, children }) => children.length ?
                <div key={row.id}>{eventButton(row)}
                  <div className="step-tools">{children.map(eventButton)}</div>
                </div> : eventButton(row))}
            </details>)}
          </section>;
        })}
        {taskCount > limit && <button className="retry" onClick={() => setLimit(limit + 20)}>Show more</button>}
      </div>
      {entry ? <Inspector key={entry.id} entry={entry} items={items} runId={runId} path={stream ? "runs/" + runId : undefined} label={group.description || group.label}/>
        : <p>{items.length ? "No matching activity." : "No activity recorded yet."}</p>}
    </div>
  </section>;
}
