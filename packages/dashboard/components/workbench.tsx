"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useEffect, useRef } from "react";
import {
  ListChecks,
  Bot,
  Workflow,
  Search,
  ArrowLeft,
  ChevronRight,
} from "lucide-react";
import type { Definition, Run, Activity } from "@melon/agent-contract";
import { api, readWhenReady } from "../lib/api";
import { Definitions } from "./agents/definition-detail";
import type { AgentView } from "../views";
import { ExecutionView } from "./runs/execution";
import { RunRecovery } from "./runs/run-recovery";
import { ActivityView, Progress, type ActivityFocus } from "./runs/activity";
import { duration } from "../lib/activity";
import { Documents } from "./workspace/documents";
import { RunResults } from "./runs/run-results";
import { WorkspaceHeader } from "./workspace-header";
import { Launch } from "./launch";
import { Button } from "./ui/button";

import { groupRuns, stamp, type RunSummary } from "../lib/history";
import { Conversation } from "./chat/conversation";
import { Badge } from "./ui/badge";
function Code({ value }: { value: unknown }) {
  return <pre>{JSON.stringify(value, null, 2)}</pre>;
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
  const [flat, setFlat] = useState(false);
  const tracing =
    tab === "Activity" ||
    tab === "Execution" ||
    (current?.conversationId && current.status === "running");
  const isRuns = section === "runs";
  const detail = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (selected) detail.current?.focus();
    setFocusEvent(undefined);
  }, [selected, current?.id]);
  useEffect(() => {
    let request: AbortController | undefined;
    async function loadCatalog() {
      request?.abort();
      request = new AbortController();
      const { signal } = request;
      try {
        const result = await readWhenReady<Definition[]>("catalog", signal, setCatalogError);
        if (signal.aborted) return;
        setDefs(result);
        setCatalogError("");
      } catch {
        if (!signal.aborted) setCatalogError("Couldn’t load the catalog.");
      }
    }
    void loadCatalog();
    if (!isRuns) window.addEventListener("focus", loadCatalog);
    return () => {
      window.removeEventListener("focus", loadCatalog);
      request?.abort();
    };
  }, [rev, isRuns, selected]);
  useEffect(() => {
    if (!isRuns) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let loadedTerminalDetail = false;
    let lastStatus: Run["status"] | undefined;
    let stream: EventSource | undefined;
    let fallback = false;
    setItems([]);
    if (selected && tracing && streamActivity) {
      stream = new EventSource("/api/runs/" + selected + "/stream");
      stream.onmessage = (event) => {
        if (!live) return;
        const { batch, done } = JSON.parse(event.data) as {
          batch: Activity[];
          done: boolean;
        };
        if (batch.length)
          setItems((previous) =>
            [
              ...new Map(
                [...previous, ...batch].map((event) => [event.id, event]),
              ).values(),
            ].sort(
              (a, b) =>
                a.time.localeCompare(b.time) || a.id.localeCompare(b.id),
            ),
          );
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
      const run = await api<Run>(
        "runs/" + selected + (streamActivity ? "?summary=1" : ""),
      );
      const activity =
        tracing && (!stream || fallback)
          ? await api<Activity[]>("runs/" + selected + "/activity")
          : undefined;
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
        const listed = list.value.find((r) => r.id === selected);
        if (loadedTerminalDetail && listed && listed.status !== lastStatus) {
          refresh((r) => r + 1);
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
        loadedTerminalDetail =
          !!run && ["completed", "failed", "cancelled"].includes(run.status);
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
      if (
        live &&
        (list.status === "rejected" ||
          list.value.some(
            (row) => row.status === "running" || row.status === "queued",
          ) ||
          (selected && !loadedTerminalDetail))
      )
        timer = setTimeout(() => {
          timer = undefined;
          void load();
        }, 2000);
    }
    const focus = () => {
      if (!timer) void load();
    };
    window.addEventListener("focus", focus);
    void load();
    return () => {
      window.removeEventListener("focus", focus);
      live = false;
      stream?.close();
      clearTimeout(timer);
    };
  }, [selected, isRuns, tracing, rev, streamActivity, router]);
  const conversational = defs?.filter((d) => d.conversation) ?? [];
  const jobs = defs?.filter((d) => !d.conversation) ?? [];
  const [includeChats, setIncludeChats] = useState(false);
  const isChat = (row: RunSummary) =>
    conversational.some((d) => d.id === row.agentId);
  const showChats =
    includeChats || !!runs?.some((r) => r.id === selected && isChat(r));
  const historyRows = (runs ?? []).filter((r) => showChats || !isChat(r));
  const visible = historyRows.filter(
    (r) =>
      (filter === "all" || r.status === filter) &&
      ((r.subject ?? "") + " " + r.agentName + " " + r.id)
        .toLowerCase()
        .includes(query.toLowerCase()),
  );
  const chat =
    conversational.find((d) => d.id === selected) ?? conversational[0];
  const chatHref = sessionBase ? newRunHref : !defs ? "/chat" : chat && "/chat/" + chat.id;
  const catalogNotice = catalogError && (
    <p role="status">
      {catalogError}{" "}
      <button className="retry" onClick={() => refresh((r) => r + 1)}>
        Try again
      </button>
    </p>
  );
  if (section === "chat" || section === "s") {
    if (!defs)
      return (
        <main>
          <WorkspaceHeader title={title} active="chat" agentsHref="/agents" runsHref="/runs" chatHref={chatHref} />
          <div className="page">{catalogNotice || <p role="status">Opening conversations…</p>}</div>
        </main>
      );
    return (
      <Conversation
        key={section + selected}
        choices={conversational}
        title={title}
        views={views}
        initial={section === "chat" ? selected : undefined}
        id={section === "s" ? selected : undefined}
      />
    );
  }
  return (
    <main>
      <WorkspaceHeader
        title={title}
        active={isRuns ? "runs" : "agents"}
        agentsHref="/agents"
        runsHref="/runs"
        chatHref={chatHref}
      />
      <div className={isRuns && selected ? "page run-page" : "page"}>
        <div className="title">
          <h1>
            {isRuns && selected ? (
              <Link className="back" href="/runs">
                <ArrowLeft size={14} /> All runs
              </Link>
            ) : isRuns ? (
              "Runs"
            ) : (
              "Agents"
            )}
          </h1>
          {!isRuns &&
          chat &&
          (selected ?? defs?.find((d) => d.kind !== "workflow")?.id) ===
            chat.id ? (
            <Button asChild>
              <Link href={"/chat/" + chat.id}>New chat</Link>
            </Button>
          ) : newRunHref ? (
            <Button asChild>
              <Link href={newRunHref}>{newRunLabel}</Link>
            </Button>
          ) : jobs.length ? (
            <Launch defs={jobs} initial={isRuns ? undefined : selected} />
          ) : null}
        </div>
        {catalogNotice}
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
                  {runs && <span className="count">{historyRows.length}</span>}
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
                {runs?.some(isChat) && !selected && (
                  <button
                    className="history-toggle"
                    aria-pressed={showChats}
                    onClick={() => setIncludeChats(!includeChats)}
                  >
                    {showChats
                      ? "Hide conversation activity"
                      : "Include conversation activity"}
                  </button>
                )}
                {visible.some((r) => r.conversationId) && (
                  <button
                    className="history-toggle"
                    aria-pressed={flat}
                    onClick={() => setFlat(!flat)}
                  >
                    {flat ? "Group by conversation" : "Show individual runs"}
                  </button>
                )}
                {groupRuns(visible, flat).map((group) => {
                  const rows = group.map((r) => {
                    const Icon =
                      defs?.find((d) => d.id === r.agentId)?.kind === "workflow"
                        ? Workflow
                        : Bot;
                    return (
                      <Link
                        key={r.id}
                        href={"/runs/" + r.id}
                        aria-current={r.id === selected ? "page" : undefined}
                        className={
                          "entry " + (r.id === selected ? "active" : "")
                        }
                      >
                        <span className="run-symbol">
                          <Icon size={17} />
                        </span>
                        <span className="run-identity">
                          <strong>{r.subject || r.agentName}</strong>
                          <small className="mono">{r.id.slice(0, 8)}</small>
                        </span>
                        <time dateTime={r.createdAt}>{stamp(r.createdAt)}</time>
                        <Badge status={r.status} />
                        <ChevronRight className="entry-arrow" size={15} />
                      </Link>
                    );
                  });
                  const first = group[0];
                  if (group.length === 1) return rows[0];
                  return (
                    <details
                      className="history-group"
                      key={first.conversationId}
                      open={group.some((r) => r.id === selected)}
                    >
                      <summary>
                        {first.subject || first.agentName}
                        <small>
                          {group.length} turns · {first.status}
                        </small>
                      </summary>
                      {rows}
                    </details>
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
                        : historyRows.length
                          ? "No matching runs"
                          : "No runs yet"}
                    </h3>
                    {runs && (
                      <p>
                        {historyRows.length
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
                          <h2 tabIndex={-1} ref={detail}>
                            {current.agentName}
                          </h2>
                          {defs?.some((d) => d.id === current.agentId) && (
                            <Link
                              className="definition-link"
                              href={"/agents/" + current.agentId}
                            >
                              {defs.find((d) => d.id === current.agentId)
                                ?.kind === "workflow"
                                ? "Workflow details"
                                : "Agent details"}
                              <ChevronRight size={14} aria-hidden="true" />
                            </Link>
                          )}
                        </div>
                        <div className="run-identity">
                          <small className="mono">{current.id}</small>
                          {!current.conversationId && isChat(current) && (
                            <Link
                              className="definition-link"
                              href={"/s/" + current.id}
                            >
                              Open archived report
                            </Link>
                          )}
                          {current.conversationId && (
                            <Link
                              className="definition-link"
                              href={
                                (sessionBase ?? "/s") +
                                "/" +
                                encodeURIComponent(current.conversationId) +
                                (current.turnId
                                  ? "#turn-" + current.turnId
                                  : "")
                              }
                            >
                              Open conversation <ChevronRight size={14} />
                            </Link>
                          )}
                        </div>
                        <Badge status={current.status} />
                      </div>
                      <div className="tabs">
                        {[
                          "Overview",
                          "Execution",
                          "Activity",
                          ...(defs?.find((d) => d.id === current.agentId)
                            ?.workspace
                            ? ["Files"]
                            : []),
                        ].map((t) => (
                          <button
                            key={t}
                            aria-pressed={t === tab}
                            onClick={() => {
                              setFocusEvent(undefined);
                              setTab(t);
                            }}
                          >
                            {t}
                          </button>
                        ))}
                      </div>
                      {tab !== "Activity" && tab !== "Files" && (
                        <RunRecovery
                          key={"recovery-" + current.id + current.workflowId}
                          run={current}
                          resumed={() => refresh((r) => r + 1)}
                          inspect={() =>
                            inspect({ failure: current.status === "failed" })
                          }
                        >
                          {!newRunHref &&
                            tab === "Overview" &&
                            jobs.some((d) => d.id === current.agentId) && (
                              <Launch
                                defs={jobs.filter(
                                  (d) => d.id === current.agentId,
                                )}
                                initial={current.agentId}
                                previous={current.input}
                              />
                            )}
                        </RunRecovery>
                      )}
                      {tab === "Files" ? (
                        <Documents
                          key={current.id}
                          agent={current.agentId}
                          run={current.id}
                        />
                      ) : tab === "Execution" ? (
                        <ExecutionView
                          key={current.id}
                          run={current}
                          items={items}
                          inspect={inspect}
                        />
                      ) : tab === "Activity" ? (
                        <ActivityView
                          initial={focusEvent}
                          stream={streamActivity}
                          runId={current.id}
                          key={current.id}
                          items={items}
                          live={
                            current.status === "running" ||
                            current.status === "queued"
                          }
                        />
                      ) : (
                        <>
                          <div className="metrics">
                            <Progress
                              run={current}
                              latest={items.at(-1)?.title}
                            />
                            <div>
                              <small>Started</small>
                              <b>{stamp(current.createdAt)}</b>
                            </div>
                            <div>
                              <small>Duration</small>
                              <b>
                                {duration(
                                  (current.status === "running"
                                    ? Date.now()
                                    : Date.parse(current.updatedAt)) -
                                    Date.parse(current.createdAt),
                                )}
                              </b>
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
                          {current.error &&
                            !["failed", "cancelled"].includes(
                              current.status,
                            ) && <p role="alert">{current.error}</p>}
                          {current.reportNote && (
                            <p role="status">{current.reportNote}</p>
                          )}
                          {current.result !== undefined && (
                            <RunResults
                              key={current.id}
                              view={views?.get(current.agentId)}
                              runId={current.id}
                              value={current.result}
                            />
                          )}
                          <details aria-label="Run input">
                            <summary>Run input</summary>
                            <Code value={current.input} />
                          </details>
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
