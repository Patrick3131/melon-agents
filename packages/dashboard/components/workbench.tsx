"use client";
import { QueryClientProvider } from "@tanstack/react-query";
import { createChatClient, useTranscript } from "./chat/chat-queries";
import { ChatLoading } from "./chat/chat-loading";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useEffect, useMemo, useRef } from "react";
import {
  ListChecks,
  Bot,
  Workflow,
  Search,
  ArrowLeft,
  ChevronRight,
  ChevronLeft,
} from "lucide-react";
import type { Definition, Run, Activity } from "@melon/agent-contract";
import { api, readWhenReady } from "../lib/api";
import { ScheduledTasks } from "./agents/scheduled-tasks";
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

import { stamp, type RunSummary } from "../lib/history";
import { useRunHistory } from "./runs/use-run-history";
import { definitionHref } from "../lib/utils";
import { Conversation } from "./chat/conversation";
import { Badge } from "./ui/badge";
function Code({ value }: { value: unknown }) {
  return <pre>{JSON.stringify(value, null, 2)}</pre>;
}
export default function Workbench(props: Parameters<typeof Workspace>[0]) {
  const [client] = useState(createChatClient);
  return <QueryClientProvider client={client}><Workspace {...props} /></QueryClientProvider>;
}

function Workspace({
  section,
  selected,
  views,
  streamActivity = false,
  pagedHistory = false,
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
  pagedHistory?: boolean;
  views?: ReadonlyMap<string, AgentView>;
  section: string;
  selected?: string;
}) {
  const router = useRouter();
  const [defs, setDefs] = useState<Definition[]>(),
    [current, setCurrent] = useState<Run>(),
    [items, setItems] = useState<Activity[]>([]),
    [tab, setTab] = useState("Overview"),
    [error, setError] = useState(""),
    [catalogError, setCatalogError] = useState(""),
    [rev, refresh] = useState(0);
  const [catalogRevision, retryCatalog] = useState(0);
  const [focusEvent, setFocusEvent] = useState<ActivityFocus>();
  function inspect(focus: ActivityFocus) {
    setFocusEvent(focus);
    setTab("Activity");
  }
  const conversational = useMemo(() => defs?.filter((d) => d.conversation || d.channelOnly || d.dashboardChat) ?? [], [defs]);
  const jobs = defs?.filter((d) => !d.conversation && !d.channelOnly && !d.dashboardChat) ?? [];
  const activeDefinition = selected ? defs?.find(d => d.id === selected) : defs?.find(d => d.kind !== "workflow");
  const isChat = (row: RunSummary) => conversational.some(d => d.id === row.agentId);
  // The transcript endpoint authorizes independently of the catalog.
  // Start both reads together, render only when the catalog admits this agent.
  const transcript = useTranscript(section === "s" ? selected : undefined);
  const isRuns = section === "runs";
  const history = useRunHistory(isRuns, rev, pagedHistory, isChat,
    !!current && current.id === selected && isChat(current));
  const { runs, listError, query, filter, flat, showChats, page, pages } = history;
  const sidebar = useRef<HTMLElement>(null);
  function changePage(next: number) {
    history.setPage(next);
    sidebar.current?.scrollTo(0, 0);
    if (sidebar.current && sidebar.current.getBoundingClientRect().top < 0) window.scrollTo(0, 0);
  }
  const listedStatus = runs?.find(row => row.id === selected)?.status;
  // A finished run can be resumed elsewhere. Only invalidate its detail on
  // a real status change, not when the first history response arrives.
  const previous = useRef<{ id?: string; status?: Run["status"] }>({});
  const [detailRevision, reloadDetail] = useState(0);
  useEffect(() => {
    const { id, status } = previous.current;
    previous.current = { id: selected, status: listedStatus };
    if (selected && id === selected && status && listedStatus && status !== listedStatus &&
        !["queued", "running"].includes(status)) reloadDetail(r => r + 1);
  }, [listedStatus, selected]);
  const tracing = (!current || selected === current.id) && (
    tab === "Activity" ||
    tab === "Execution" ||
    (!!current?.conversationId && current.status === "running")
  );
  const detail = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (selected === current?.id) detail.current?.focus({ preventScroll: true });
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
        if (!signal.aborted) setCatalogError("Couldn’t load the agent catalog. Check the backend connection.");
      }
    }
    void loadCatalog();
    if (!isRuns) window.addEventListener("focus", loadCatalog);
    return () => {
      window.removeEventListener("focus", loadCatalog);
      request?.abort();
    };
  }, [catalogRevision, isRuns]);
  useEffect(() => {
    setError("");
    setTab("Overview");
    setCurrent(undefined);
  }, [selected]);
  useEffect(() => {
    if (!isRuns || !selected) return;
    const controller = new AbortController();
    const { signal } = controller;
    const path = "runs/" + encodeURIComponent(selected);
    let timer: ReturnType<typeof setTimeout> | undefined;
    let loading = false;
    let terminal = false;
    let stream: EventSource | undefined;
    let fallback = false;
    setItems([]);
    if (tracing && streamActivity) {
      stream = new EventSource("/api/" + path + "/stream");
      stream.onmessage = (event) => {
        if (signal.aborted) return;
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
        terminal = false;
        void load();
      };
    }
    async function load() {
      if (loading || terminal || signal.aborted) return;
      clearTimeout(timer);
      loading = true;
      try {
        const run = await api<Run>(path + (streamActivity ? "?summary=1" : ""), { signal });
        if (signal.aborted) return;
        if (run.id !== selected) {
          router.replace("/runs/" + encodeURIComponent(run.id));
          return;
        }
        setCurrent(run);
        if (tracing && (!stream || fallback)) {
          const activity = await api<Activity[]>(path + "/activity", { signal });
          if (signal.aborted) return;
          setItems(activity);
        }
        terminal = ["completed", "failed", "cancelled"].includes(run.status);
        setError("");
      } catch (reason) {
        if (signal.aborted) return;
        setError(reason instanceof Error ? reason.message : "Couldn’t load this run.");
      } finally {
        loading = false;
      }
      if (!terminal) timer = setTimeout(load, 2000);
    }
    window.addEventListener("focus", load);
    void load();
    return () => {
      window.removeEventListener("focus", load);
      controller.abort();
      stream?.close();
      clearTimeout(timer);
    };
  }, [selected, isRuns, tracing, rev, streamActivity, router, detailRevision]);
  const chat =
    conversational.find((d) => d.id === selected) ?? conversational[0];
  const chatHref = sessionBase ? newRunHref : !defs || chat ? "/chat" : undefined;
  const scheduled = defs?.filter(d => d.scheduling);
  const schedulesHref = scheduled?.length ? "/schedules" : undefined;
  const catalogNotice = catalogError && (
    <p role="status">
      {catalogError}{" "}
      <button className="retry" onClick={() => retryCatalog((r) => r + 1)}>
        Try again
      </button>
    </p>
  );
  if (section === "schedules") return (
    <main>
      <WorkspaceHeader title={title} active="schedules" agentsHref="/agents" runsHref="/runs"
        chatHref={chatHref} schedulesHref={schedulesHref} />
      <div className="page">
        {catalogNotice || (scheduled ? <ScheduledTasks agents={scheduled} global /> : <ChatLoading>Loading schedules…</ChatLoading>)}
      </div>
    </main>
  );
  if (section === "chat" || section === "s") {
    if (!defs)
      return (
        <main className="chat-shell">
          <WorkspaceHeader title={title} active="chat" agentsHref="/agents" runsHref="/runs" chatHref={chatHref} />
          {catalogNotice ? <div className="page">{catalogNotice}</div> : <ChatLoading>Opening chats…</ChatLoading>}
        </main>
      );
    return (
      <Conversation
        query={transcript}
        choices={conversational}
        definitions={defs}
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
        schedulesHref={schedulesHref}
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
          {!isRuns && activeDefinition?.channelOnly && !activeDefinition.dashboardChat ? (
            <Button asChild>
              <Link href={"/chat/" + activeDefinition.id}>View {activeDefinition.channelOnly.channel} chats</Link>
            </Button>
          ) : !isRuns && chat && activeDefinition?.id === chat.id ? (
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
              <aside ref={sidebar} aria-busy={history.pending} className="run-list" aria-label="Run history">
                <div className="run-list-heading">
                  <ListChecks size={16} />
                  <h2>Run history</h2>
                  {runs && <span className="count">{history.total}</span>}
                </div>
                {schedulesHref && <Link className="result-link" href={schedulesHref + "#history"}>Scheduled run history →</Link>}
                <div className="filters">
                  <label className="search">
                    <Search size={15} />
                    <input
                      aria-label="Search runs"
                      placeholder="Search runs"
                      maxLength={250}
                      value={query}
                      onChange={(e) => history.search(e.target.value)}
                    />
                  </label>
                  <select
                    aria-label="Status filter"
                    value={filter}
                    onChange={(e) => history.selectStatus(e.target.value)}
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
                {history.hasChats && !selected && (
                  <button
                    className="history-toggle"
                    aria-pressed={showChats}
                    onClick={history.toggleChats}
                  >
                    {showChats
                      ? "Hide chat activity"
                      : "Include chat activity"}
                  </button>
                )}
                {history.hasGroups && (
                  <button
                    className="history-toggle"
                    aria-pressed={flat}
                    onClick={history.toggleFlat}
                  >
                    {flat ? "Group by chat" : "Show individual runs"}
                  </button>
                )}
                {history.groups.map((group) => {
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
                {pages !== undefined && pages > 1 && (
                  <nav className="run-pages" aria-label="Run history pages">
                    <Button disabled={history.pending || page <= 1} aria-label="Previous page" onClick={() => changePage(page - 1)}>
                      <ChevronLeft size={16} />
                    </Button>
                    <span aria-live="polite">{history.pending ? "Loading…" : `Page ${page} of ${pages}`}</span>
                    <Button disabled={history.pending || page >= pages} aria-label="Next page" onClick={() => changePage(page + 1)}>
                      <ChevronRight size={16} />
                    </Button>
                  </nav>
                )}
                {listError && (
                  <p className="muted" role="alert">
                    {listError}
                  </p>
                )}
                {!history.groups.length && !listError && (
                  <div className="empty" role="status">
                    <ListChecks size={26} />
                    <h3>
                      {!runs
                        ? "Loading runs…"
                        : query.trim() || filter !== "all"
                          ? "No matching runs"
                          : "No runs yet"}
                    </h3>
                    {runs && (
                      <p>
                        {query.trim() || filter !== "all"
                          ? "Try another search or status."
                          : "Start a run to see its progress and results here."}
                      </p>
                    )}
                  </div>
                )}
              </aside>
              {selected && (
                <section key={selected} className="inspector">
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
                              href={definitionHref(current.agentId)}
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
                              Open chat <ChevronRight size={14} />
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
