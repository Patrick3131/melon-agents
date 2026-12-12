"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Component, type ReactNode, useState, useEffect, useRef } from "react";
import {
  ListChecks,
  Bot,
  Workflow,
  Search,
  ArrowLeft,
  ChevronRight,
} from "lucide-react";
import type { Definition, Run, Activity, Json } from "@melon/agent-contract";
import { api } from "../lib/api";
import { isEvidencePath } from "../lib/evidence";
import { Definitions } from "./definition-detail";
import type { AgentView } from "../views";
import { ExecutionView } from "./execution";
import { RunRecovery } from "./run-recovery";
import { ActivityView, Progress, type ActivityFocus } from "./activity";
import { duration } from "../lib/activity";
import { Markdown } from "./markdown";
import { WorkspaceHeader } from "./workspace-header";
import { Launch } from "./launch";
import { Button } from "./ui/button";

type RunSummary = Pick<
  Run,
  "id" | "agentId" | "agentName" | "status" | "createdAt"
>;
import { Badge } from "./ui/badge";
function Code({ value }: { value: unknown }) {
  return <pre>{JSON.stringify(value, null, 2)}</pre>;
}
function stamp(s: string) {
  return new Date(s).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}
function Result({ value, runId, field, describe }: { value: Json; runId: string; field?: string; describe?: AgentView["describeItem"] }) {
  if (typeof value === "string" && field) {
    const screenshot = field === "screenshotUrl" &&
      value.startsWith(`/api/runs/${runId}/`) && isEvidencePath(value);
    const webLink = field !== "screenshotUrl" && /url$/i.test(field) && /^https?:\/\//i.test(value);
    if (screenshot || webLink) {
      return (
        <a className="result-link" href={value} target="_blank" rel="noreferrer">
          {screenshot ? "View screenshot" : value}
        </a>
      );
    }
  }
  if (Array.isArray(value) && !value.length)
    return <span className="empty-value">None</span>;
  if (Array.isArray(value))
    return (
      <div className="result">
        {value.map((v, i) => {
          const item = v && typeof v === "object" && !Array.isArray(v) ? v : {};
          const { label, detail } = describe?.(v, i, field) ?? {
            label: item.name ?? item.title ?? item.id ?? (typeof v === "string" ? v : undefined),
            detail: typeof item.status === "string" ? item.status : "",
          };
          return (
            <details key={i} open={value.length === 1}>
              <summary>
                {String(label ?? "Item " + (i + 1))}
                {detail && <small className="result-detail">{detail}</small>}
              </summary>
              <Result describe={describe} value={v} runId={runId} />
            </details>
          );
        })}
      </div>
    );
  if (value && typeof value === "object")
    return (
      <dl>
        {Object.entries(value).map(([k, v]) => (
          <div
            key={k}
            className={
              v && typeof v === "object" ? "result-section" : undefined
            }
          >
            <dt>
              {k.replace(/([a-z])([A-Z])/g, "$1 $2").replaceAll("_", " ")}
            </dt>
            <dd>
              <Result describe={describe} value={v} runId={runId} field={k} />
            </dd>
          </div>
        ))}
      </dl>
    );
  return <span>{String(value)}</span>;
}
class ViewBoundary extends Component<{ children: ReactNode; fallback: ReactNode }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? this.props.fallback : this.props.children; }
}

function RemoteDetail({ url, render }: { url: string; render: (data: Json) => ReactNode }) {
  const [data, setData] = useState<Json>();
  const [error, setError] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    api<Json>(url, { signal: controller.signal }).then(setData).catch(() => {
      if (!controller.signal.aborted) setError(true);
    });
    return () => controller.abort();
  }, [url]);
  if (error) return <p role="alert">Couldn’t load details. Reopen to retry.</p>;
  return data === undefined ? <p>Loading details…</p> : render(data);
}

function RunResults({ view: entry, runId, value }: { view?: AgentView; runId: string; value: Json }) {
  const [loaded, setLoaded] = useState<AgentView>();
  useEffect(() => {
    let active = true;
    entry?.load?.().then(view => { if (active) setLoaded(view); })
      .catch(() => { if (active) setLoaded({}); });
    return () => { active = false; };
  }, [entry]);
  if (entry?.load && !loaded) return <p>Loading results…</p>;
  const view = loaded ?? entry;
  const View = view?.Results;
  const detail = (item: Json) => <Result value={item} runId={runId} describe={view?.describeItem} />;
  const fallback = <><h3>Results</h3><Result value={value} runId={runId} /></>;
  return <ViewBoundary fallback={fallback}>
    {View ? <View value={value} detail={(item, path) => Array.isArray(path)
      ? <RemoteDetail key={path.join("/")} url={"runs/" + runId + "?path=" + encodeURIComponent(path.join("/"))} render={detail}/>
      : detail(item)} /> : <><h3>Results</h3>{typeof value === "string" ? <Markdown text={value}/> : detail(value)}</>}
  </ViewBoundary>;
}

export default function Workbench({
  section,
  selected,
  views,
  streamActivity = false,
  title = "Melon Agents",
  newRunHref,
  newRunLabel = "New run",
  sessionBase,
}: {
  title?: string;
  newRunHref?: string;
  newRunLabel?: string;
  sessionBase?: string;
  streamActivity?: boolean;
  views?: ReadonlyMap<string, AgentView>;
  section: string;
  selected?: string;
}) {
  const router = useRouter();
  const [defs, setDefs] = useState<Definition[]>(),
    [runs, setRuns] = useState<RunSummary[]>(),
    [current, setCurrent] = useState<Run>(),
    [items, setItems] = useState<Activity[]>([]),
    [tab, setTab] = useState("Overview"),
    [filter, setFilter] = useState("all"),
    [query, setQuery] = useState(""),
    [error, setError] = useState(""),
    [listError, setListError] = useState(""),
    [catalogError, setCatalogError] = useState(""),
    [rev, refresh] = useState(0);
  const [focusEvent, setFocusEvent] = useState<ActivityFocus>();
  function inspect(focus: ActivityFocus) {
    setFocusEvent(focus);
    setTab("Activity");
  }
  const tracing = tab === "Activity" || tab === "Execution";
  const isRuns = section === "runs";
  const detail = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (selected) detail.current?.focus();
    setFocusEvent(undefined);
  }, [selected, current?.id]);
  useEffect(() => {
    let live = true;
    api<Definition[]>("catalog")
      .then((result) => {
        if (live) {
          setDefs(result);
          setCatalogError("");
        }
      })
      .catch(() => {
        if (live) setCatalogError("Couldn’t load the catalog.");
      });
    return () => {
      live = false;
    };
  }, [rev, isRuns]);
  useEffect(() => {
    if (!isRuns) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    let loadedTerminalDetail = false;
    let lastStatus: Run["status"] | undefined;
    let stream: EventSource | undefined;
    let fallback = false;
    setItems([]);
    if (selected && tracing && streamActivity) {
      stream = new EventSource("/api/runs/" + selected + "/stream");
      stream.onmessage = event => {
        if (!live) return;
        const { batch, done } = JSON.parse(event.data) as { batch: Activity[]; done: boolean };
        if (batch.length) setItems(previous => [...new Map([...previous, ...batch].map(event=>[event.id,event])).values()].sort((a, b) =>
          a.time.localeCompare(b.time) || a.id.localeCompare(b.id)));
        if (done) stream?.close();
      };
      stream.onerror = () => {
        stream?.close();
        fallback = true;
        loadedTerminalDetail = false;
      };
    }
    async function loadDetail() {
      if (!selected || loadedTerminalDetail) return;
      const run = await api<Run>("runs/" + selected + (streamActivity ? "?summary=1" : ""));
      const activity = tracing && (!stream || fallback) ? await api<Activity[]>("runs/" + selected + "/activity") : undefined;
      return { run, activity };
    }
    async function load() {
      const [list, detail] = await Promise.allSettled([
        api<RunSummary[]>("runs"),
        loadDetail(),
      ]);
      if (!live) return;
      if (list.status === "fulfilled") {
        setRuns(list.value);
        const listed = list.value.find(r => r.id === selected);
        if (loadedTerminalDetail && listed && listed.status !== lastStatus) {
          refresh(r => r + 1);
          return;
        }
        setListError("");
      } else {
        setListError("Couldn’t load run history.");
      }
      if (detail.status === "fulfilled" && detail.value) {
        const { run, activity } = detail.value;
        if (run && run.id !== selected) {
          router.replace("/runs/" + encodeURIComponent(run.id));
          return;
        }
        lastStatus = run?.status;
        loadedTerminalDetail = !!run && ["completed", "failed", "cancelled"].includes(run.status);
        setCurrent(run);
        if (activity) setItems(activity);
        setError("");
      } else if (detail.status === "rejected") {
        setError(
          detail.reason instanceof Error
            ? detail.reason.message
            : "Couldn’t load this run.",
        );
      }
      if (live) timer = setTimeout(load, 2000);
    }
    load();
    return () => {
      live = false;
      stream?.close();
      clearTimeout(timer);
    };
  }, [selected, isRuns, tracing, rev, streamActivity, router]);
  const visible = (runs ?? []).filter(
    (r) =>
      (filter === "all" || r.status === filter) &&
      (r.agentName + " " + r.id).toLowerCase().includes(query.toLowerCase()),
  );
  return (
    <main>
      <WorkspaceHeader title={title} active={isRuns ? "runs" : "agents"} agentsHref="/agents" runsHref="/runs" chatHref={sessionBase ? newRunHref : undefined} />
      <div className={isRuns && selected ? "page run-page" : "page"}>
        <div className="title">
          <h1>{isRuns && selected ? <Link className="back" href="/runs"><ArrowLeft size={14}/> All runs</Link> : isRuns ? "Runs" : "Agents"}</h1>
          {newRunHref ? <Button asChild><Link href={newRunHref}>{newRunLabel}</Link></Button> : <Launch defs={defs ?? []} initial={isRuns ? undefined : selected} />}
        </div>
        {catalogError && (
          <p role="alert">
            {catalogError}{" "}
            <button className="retry" onClick={() => refresh((r) => r + 1)}>
              Try again
            </button>
          </p>
        )}
        {!isRuns ? (
          defs ? (
            <Definitions defs={defs} selected={selected} />
          ) : (
            !catalogError && (
              <p className="muted" role="status">
                Loading definitions…
              </p>
            )
          )
        ) : (
          <>
            {error && <p role="alert">{error}</p>}
            <div className={"workbench " + (selected ? "chosen" : "history")}>
              <aside className="run-list" aria-label="Run history">
                <div className="run-list-heading">
                  <ListChecks size={16} />
                  <h2>Run history</h2>
                  {runs && <span className="count">{runs.length}</span>}
                </div>
                <div className="filters">
                  <label className="search">
                    <Search size={15} />
                    <input
                      aria-label="Search runs"
                      placeholder="Search runs"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                    />
                  </label>
                  <select
                    aria-label="Status filter"
                    value={filter}
                    onChange={(e) => setFilter(e.target.value)}
                  >
                    {[
                      "all",
                      "queued",
                      "running",
                      "completed",
                      "failed",
                      "cancelled",
                    ].map((f) => (
                      <option key={f} value={f}>
                        {f === "all" ? "All statuses" : f}
                      </option>
                    ))}
                  </select>
                </div>
                {visible.map((r) => {
                  const Icon =
                    defs?.find((d) => d.id === r.agentId)?.kind === "workflow"
                      ? Workflow
                      : Bot;
                  return (
                    <Link
                      key={r.id}
                      href={"/runs/" + r.id}
                      aria-current={r.id === selected ? "page" : undefined}
                      className={"entry " + (r.id === selected ? "active" : "")}
                    >
                      <span className="run-symbol">
                        <Icon size={17} />
                      </span>
                      <span className="run-identity">
                        <strong>{r.agentName}</strong>
                        <small className="mono">{r.id.slice(0, 8)}</small>
                      </span>
                      <time dateTime={r.createdAt}>{stamp(r.createdAt)}</time>
                      <Badge status={r.status} />
                      <ChevronRight className="entry-arrow" size={15} />
                    </Link>
                  );
                })}
                {listError && (
                  <p className="muted" role="alert">
                    {listError}
                  </p>
                )}
                {!visible.length && !listError && (
                  <div className="empty" role="status">
                    <ListChecks size={26} />
                    <h3>
                      {!runs
                        ? "Loading runs…"
                        : runs.length
                          ? "No matching runs"
                          : "No runs yet"}
                    </h3>
                    {runs && (
                      <p>
                        {runs.length
                          ? "Try another search or status."
                          : "Start a run to see its progress and results here."}
                      </p>
                    )}
                  </div>
                )}
              </aside>
              {selected && (
                <section className="inspector">
                  {current && current.id === selected ? (
                    <>
                      <div className="row">
                        <div className="run-heading">
                          <h2 tabIndex={-1} ref={detail}>{current.agentName}</h2>
                          {defs?.some((d) => d.id === current.agentId) && (
                            <Link className="definition-link" href={"/agents/" + current.agentId}>
                              {defs.find((d) => d.id === current.agentId)?.kind === "workflow"
                                ? "Workflow details" : "Agent details"}
                              <ChevronRight size={14} aria-hidden="true" />
                            </Link>
                          )}
                        </div>
                      <div className="run-identity"><small className="mono">{current.id}</small>
                      {sessionBase && current.workflowId && <Link className="definition-link" href={sessionBase+"/"+encodeURIComponent(current.workflowId)}>Open conversation <ChevronRight size={14}/></Link>}</div>
                        <Badge status={current.status} />
                      </div>
                      <div className="tabs">
                        {["Overview", "Execution", "Activity"].map((t) => (
                          <button
                            key={t}
                            aria-pressed={t === tab}
                            onClick={() => {setFocusEvent(undefined); setTab(t);}}
                          >
                            {t}
                          </button>
                        ))}
                      </div>
                      {tab !== "Activity" && (
                        <RunRecovery key={"recovery-" + current.id + current.workflowId} run={current} resumed={() => refresh(r => r + 1)}
                          inspect={() => inspect({ failure: current.status === "failed" })}>
                          {!newRunHref && tab === "Overview" &&
                            defs?.some(d => d.id === current.agentId) && (
                              <Launch
                                defs={defs.filter(d => d.id === current.agentId)}
                                initial={current.agentId}
                                previous={current.input}
                              />
                            )}
                        </RunRecovery>
                      )}
                      {tab === "Execution" ? (
                        <ExecutionView key={current.id} run={current} items={items}
                          inspect={inspect} />
                      ) : tab === "Activity" ? (
                        <ActivityView initial={focusEvent} stream={streamActivity} runId={current.id} key={current.id} items={items} live={current.status === "running" || current.status === "queued"} />
                      ) : (
                        <>
                          <div className="metrics">
                            <Progress run={current}/>
                            <div>
                              <small>Started</small>
                              <b>{stamp(current.createdAt)}</b>
                            </div>
                            <div>
                              <small>Duration</small>
                              <b>{duration((current.status === "running" ? Date.now() : Date.parse(current.updatedAt)) - Date.parse(current.createdAt))}</b>
                            </div>
                            <div>
                              <small>Version</small>
                              <b>{current.version}</b>
                            </div>
                          </div>
                          {["running", "queued"].includes(current.status) && (
                            <Button
                              onClick={async () => {
                                try {
                                  await api("runs/" + current.id + "/cancel", {
                                    method: "POST",
                                  });
                                  refresh((r) => r + 1);
                                } catch {
                                  setError("Could not cancel run");
                                }
                              }}
                            >
                              Cancel run
                            </Button>
                          )}
                          {current.error && !["failed", "cancelled"].includes(current.status) && <p role="alert">{current.error}</p>}
                          {current.reportNote && <p role="status">{current.reportNote}</p>}
                          {current.result !== undefined && (
                            <RunResults key={current.id} view={views?.get(current.agentId)} runId={current.id} value={current.result} />
                          )}
                          <section aria-label="Run input">
                            <h3>Run input</h3>
                            <Code value={current.input} />
                          </section>

                        </>
                      )}
                    </>
                  ) : (
                    !error && (
                      <p className="muted" role="status">
                        Opening run…
                      </p>
                    )
                  )}
                </section>
              )}
            </div>
          </>
        )}
      </div>
    </main>
  );
}
