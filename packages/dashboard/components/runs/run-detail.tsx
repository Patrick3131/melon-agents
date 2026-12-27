"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useEffect, useRef } from "react";
import { ChevronRight } from "lucide-react";
import type { Definition, Run, Activity } from "@melon/agent-contract";
import type { AgentView } from "../../views";
import { api } from "../../lib/api";
import { Launch } from "../launch";
import { Button } from "../ui/button";
import { Badge } from "../ui/badge";
import { stamp } from "../../lib/history";
import { scopedPath, teamLink } from "../../lib/teams";
import { ExecutionView } from "./execution";
import { RunRecovery } from "./run-recovery";
import { ActivityView, Progress, type ActivityFocus } from "./activity";
import { duration } from "../../lib/activity";
import { Documents } from "../workspace/documents";
import { RunResults } from "./run-results";
function Code({ value }: { value: unknown }) {
  return <pre>{JSON.stringify(value, null, 2)}</pre>;
}

export function RunDetail({ selected, team, defs, views, streamActivity, newRunHref, sessionBase }: {
  selected: string;
  team: string;
  defs: Definition[];
  views?: ReadonlyMap<string, AgentView>;
  streamActivity?: boolean;
  newRunHref?: string;
  sessionBase?: string;
}) {
  const router = useRouter();
  const jobs = defs.filter(d => !d.conversation && !d.channelOnly && !d.dashboardChat);
  const isChat = (row: Run) => defs.some(d => d.id === row.agentId && !jobs.includes(d));
  const [current, setCurrent] = useState<Run>(),
    [items, setItems] = useState<Activity[]>([]),
    [tab, setTab] = useState("Overview"),
    [error, setError] = useState(""),
    [rev, refresh] = useState(0);
  const [focusEvent, setFocusEvent] = useState<ActivityFocus>();
  function inspect(focus: ActivityFocus) {
    setFocusEvent(focus);
    setTab("Activity");
  }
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
    setError("");
    setTab("Overview");
    setCurrent(undefined);
  }, [selected]);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const path = "runs/" + encodeURIComponent(selected);
    let timer: ReturnType<typeof setTimeout> | undefined;
    let loading = false;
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
        void load();
      };
    }
    async function load() {
      if (loading || signal.aborted) return;
      clearTimeout(timer);
      let terminal = false;
      loading = true;
      try {
        const run = await api<Run>(path + (streamActivity ? "?summary=1" : ""), { signal });
        if (signal.aborted) return;
        if (run.id !== selected) {
          router.replace(scopedPath("/runs/" + encodeURIComponent(run.id),team));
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
        const status = (reason as { status?: number }).status;
        if (status && status < 500) {
          terminal = true;
          setCurrent(undefined);
          setItems([]);
        }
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
  }, [selected, tracing, rev, streamActivity, router, team]);
  if (team && current && !defs.some(d => d.id === current.agentId)) return <p role="status">Run unavailable in this team.</p>;
  return <div className="run-page chosen">
    {error && <p role="alert">{error}</p>}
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
                  href={teamLink(team,"members",{agent:current.agentId})}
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
                  href={teamLink(team,"chats",{chat:current.id})}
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
              stream={!!streamActivity}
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
  </div>;
}
