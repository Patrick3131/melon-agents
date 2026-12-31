"use client";
import { InspectionValue } from "./inspection-value";
import { ChatLoading } from "./chat-loading";
import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Search,
  X,
} from "lucide-react";
import type {
  ActivityInspection,
  AgentInspection,
  Failure,
  SessionMetrics,
  TokenCounts,
  ToolInspection,
} from "@melon/agent-contract";
import { QueryClient, useQuery, type UseQueryResult } from "@tanstack/react-query";
import { activityQuery, type ActivityReport, type ActivityRow } from "./activity-query";
import { api } from "../../lib/api";
import { duration, humanize, usageByRole } from "../../lib/activity";
import { RequestUsage } from "../runs/request-usage";
import styles from "./activity-inspector.module.css";

const compact = new Intl.NumberFormat("en", {
  notation: "compact",
  maximumFractionDigits: 1,
});
const number = (n?: number) => (n === undefined ? "—" : n.toLocaleString());
const total = (u: TokenCounts) => u.inputTokens + u.outputTokens;
const name = (id: string) =>
  humanize(id.split("__").at(-1)!).replace(/\bYoutube\b/g, "YouTube");
const count = (n: number, noun: string) =>
  n + " " + noun + (n === 1 ? "" : "s");

export function UsageHint({ metrics }: { metrics: SessionMetrics }) {
  if (!metrics.total) return null;
  return (
    <span
      className={styles.hint}
      title={number(total(metrics.total)) + " tokens reported by Eve"}
    >
      {compact.format(total(metrics.total))} tokens
    </span>
  );
}

function AgentUsage({ agents }: { agents: AgentInspection[] }) {
  const counts = agents[0]?.metrics?.total;
  const { rows, recorded } = usageByRole(agents);
  if (!recorded || agents.length < 2) return null;
  return (
    <span className={styles.shares}>
      {(!counts || recorded !== total(counts)) && (
        <small>Measured agent requests · {number(recorded)} tokens</small>
      )}
      {rows.map((row, i) => (
        <span className={styles.share} key={i}>
          <span>
            {name(row.role)}
            {row.sessions > 1 && (
              <small> · {count(row.sessions, "session")}</small>
            )}
          </span>
          <span className={styles.track} aria-hidden>
            <span style={{ width: (100 * row.tokens) / recorded + "%" }} />
          </span>
          <span>{number(row.tokens)} tokens</span>
          <small>{((100 * row.tokens) / recorded).toFixed(1)}%</small>
        </span>
      ))}
    </span>
  );
}

function UsageSummary({
  metrics: m,
  open,
  onClick,
}: {
  metrics: SessionMetrics;
  open: boolean;
  onClick: React.MouseEventHandler<HTMLButtonElement>;
}) {
  const size = m.latest?.inputTokens;
  const percent =
    size !== undefined && m.window
      ? Math.round((size / m.window) * 100)
      : undefined;
  return (
    <button className={styles.usage} onClick={onClick} aria-expanded={open}>
      <span>
        Total chat tokens
        <strong>{m.total ? number(total(m.total)) : "Unavailable"}</strong>
      </span>
      <span>
        Last coordinator input
        <strong>
          {number(size)}
          {m.window && <small> / {number(m.window)}</small>}
        </strong>
      </span>
      {percent !== undefined && (
        <span className={styles.meter}>
          {percent}% of current window
          <progress
            value={size}
            max={m.window}
            aria-label="Last coordinator input relative to today’s configured window"
          />
        </span>
      )}
      <ChevronRight size={16} />
    </button>
  );
}

function UsageDetails({
  agents,
  metrics: m,
  scope,
}: {
  metrics: SessionMetrics;
  agents: AgentInspection[];
  scope: "Chat" | "Lead" | "Specialist";
}) {
  const root = scope === "Chat";
  const coordinator = scope !== "Specialist";
  const counts = root ? m.total : m.own;
  return (
    <div className={styles.breakdown}>
      <h3>{scope} usage</h3>
      {counts ? (
        <>
          <strong>{number(total(counts))} tokens</strong>

          <dl>
            <div>
              <dt>Input</dt>
              <dd>{number(counts.inputTokens)}</dd>
            </div>
            <div>
              <dt>Cached input</dt>
              <dd>{number(counts.cacheReadTokens)}</dd>
            </div>
            <div>
              <dt>Output</dt>
              <dd>{number(counts.outputTokens)}</dd>
            </div>
          </dl>
          <p>
            {root && "Includes specialist usage reported to Eve. "}Cached tokens
            are included in input.
          </p>
          {root &&
            agents.length > 1 &&
            usageByRole(agents).recorded !== total(counts) && (
              <p>
                Eve’s chat total differs from the sum of visible model
                requests. Agent percentages use those requests only. The two
                totals overlap.
              </p>
            )}
          {root && <AgentUsage agents={agents} />}
        </>
      ) : (
        <p>No token usage reported.</p>
      )}
      {m.latest && (
        <RequestUsage
          counts={m.latest}
          title={coordinator ? "Last coordinator request" : "Last specialist request"}
        />
      )}
      {m.latest && (
        <p>
          The last {coordinator ? "coordinator" : "specialist"} request used{" "}
          {number(m.latest.inputTokens)} input tokens. Each agent has its own
          context.
          {m.window &&
            " The current setting is " +
              number(m.window) +
              " tokens. Earlier requests may have used a different window."}
        </p>
      )}
      <p>
        {[
          m.model,
          m.compactions !== undefined && count(m.compactions, "compaction"),
        ]
          .filter(Boolean)
          .join(" · ")}
      </p>
    </div>
  );
}

function toolTime(tool: ToolInspection) {
  const ms =
    tool.end && tool.start
      ? Date.parse(tool.end) - Date.parse(tool.start)
      : undefined;
  return ms !== undefined && ms > 0 ? duration(ms) : undefined;
}

function FailureDetail({ failure }: { failure: Failure }) {
  return (
    <div className={styles.failure}>
      <strong>{failure.reason}</strong>
      <p>{failure.hint}</p>
      {failure.code && <small>{failure.code}</small>}
      {failure.id && <small>Error ID {failure.id}</small>}
    </div>
  );
}

function ToolDetail({ tool, conversation }: { tool: ToolInspection; conversation?: string }) {
  return (
    <div className={styles.payload}>
      <h3>{tool.label ?? name(tool.name)}</h3>
      <small data-state={tool.status}>
        {[
          tool.status,
          tool.start && new Date(tool.start).toLocaleTimeString(),
          toolTime(tool),
        ]
          .filter(Boolean)
          .join(" · ")}
      </small>
      {tool.failure && <FailureDetail failure={tool.failure} />}
      <InspectionValue title="Input" lines={8} conversation={conversation} markdown={false}
        text={tool.request} detail={tool.requestDetail}
        notice={tool.inputNotice ?? (!tool.request?.trim() ? "No input recorded." : undefined)} />
      <InspectionValue title="Output" lines={12} conversation={conversation} markdown={!!tool.delegation}
        text={tool.result} detail={tool.resultDetail}
        notice={tool.outputNotice ?? (tool.result?.trim() ? undefined :
          tool.status === "running" ? "Waiting for output…" :
          tool.status === "failed" ? "The call failed." : "No output recorded.")} />
    </div>
  );
}

type Call = { item: ToolInspection; index: number };

function callSummary(item: ToolInspection) {
  return item.failure?.reason || item.summary || item.request?.split("\n")[0];
}

function CallList({
  calls,
  current,
  choose,
}: {
  calls: Call[];
  current?: number;
  choose: (index: number) => void;
}) {
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const row = list.current?.querySelector<HTMLButtonElement>(
      '[aria-pressed="true"]',
    );
    if (row) row.scrollIntoView({ block: "nearest" });
  }, [current]);
  return (
    <div
      className={styles.calls}
      ref={list}
      role="group"
      aria-label="Tool calls"
    >
      {calls.map(({ item, index }, position) => {
        const summary = callSummary(item);
        return (
          <button
            key={index}
            aria-pressed={index === current}
            tabIndex={index === (current ?? calls[0].index) ? 0 : -1}
            onClick={() => choose(index)}
            onKeyDown={(event) => {
              const next = new Map([
                ["ArrowDown", position + 1],
                ["ArrowUp", position - 1],
                ["Home", 0],
                ["End", calls.length - 1],
              ]).get(event.key);
              if (next === undefined) return;
              event.preventDefault();
              if (!calls[next]) return;
              choose(calls[next].index);
              list.current
                ?.querySelectorAll("button")
                [next]?.focus({ preventScroll: true });
            }}
          >
            <small className={styles.ordinal}>{index + 1}</small>
            <strong>{item.label ?? name(item.name)}</strong>
            <span className={styles.snippet} title={summary}>
              {summary}
            </span>
            <small data-state={item.status}>
              {item.status === "completed"
                ? toolTime(item) || item.status
                : item.status}
            </small>
          </button>
        );
      })}
    </div>
  );
}

function CallNavigation({
  calls,
  position,
  choose,
  failures,
  failedOnly,
  toggle,
}: {
  calls: Call[];
  position: number;
  choose: (index: number) => void;
  failures: number;
  failedOnly: boolean;
  toggle: () => void;
}) {
  return (
    <div className={styles.navigator}>
      <div className={styles.position}>
        Call {position + 1} of {calls.length}
        <ChevronDown size={14} aria-hidden />
        <select
          aria-label="Choose tool call"
          value={calls[position].index}
          onChange={(event) => choose(Number(event.target.value))}
        >
          {calls.map(({ item, index }) => (
            <option value={index} key={index}>
              {index + 1}. {item.label ?? name(item.name)}
              {item.status === "failed" ? " · Failed" : ""}
              {callSummary(item) ? " · " + callSummary(item)?.slice(0, 80) : ""}
            </option>
          ))}
        </select>
      </div>
      {failures > 0 && (
        <button
          className={styles.filter}
          aria-pressed={failedOnly}
          onClick={toggle}
        >
          Failed ({failures})
        </button>
      )}
      <button
        aria-label="Previous call"
        disabled={!position}
        onClick={() => choose(calls[position - 1].index)}
      >
        <ChevronLeft size={16} />
      </button>
      <button
        aria-label="Next call"
        disabled={position === calls.length - 1}
        onClick={() => choose(calls[position + 1].index)}
      >
        <ChevronRight size={16} />
      </button>
    </div>
  );
}

type Selection = {
  index: number;
  view: "tools" | "usage" | "work" | "summary";
  tool?: number;
  failedOnly?: boolean;
};
function matches(agent: AgentInspection, query: string) {
  const own = [
    name(agent.name),
    agent.status,
    ...agent.assignments.map((a) => a.title),
  ]
    .join(" ")
    .toLowerCase()
    .includes(query);
  const tools = agent.tools.flatMap((t, index) => {
    const matched =
      own ||
      [
        t.label ?? name(t.name),
        t.name,
        t.summary,
        t.status,
        t.failure?.reason,
        t.failure?.code,
      ]
        .join(" ")
        .toLowerCase()
        .includes(query);
    return matched ? [{ item: t, index }] : [];
  });
  const failures = tools.filter(({ item }) => item.status === "failed");
  return { agent, tools, own, failures };
}

export function ActivityInspector({
  report, conversation, sources, pending = false,
}: {
  conversation?: string;
  report: ActivityInspection;
  sources?: ActivityRow[];
  pending?: boolean;
}) {
  const [filter, setFilter] = useState("");
  const [selection, select] = useState<Selection>();
  const trigger = useRef<HTMLButtonElement | null>(null);
  const panel = useRef<HTMLElement>(null);

  const metrics = report.agents[0]?.metrics;
  const loaded = report.agents.length;
  // Only direct specialists are known up front. Nested delegations can add more.
  const expected = 1 + (sources?.[0]?.specialists ?? 0);
  const remaining = pending ? Math.max(0, expected - loaded) : 0;
  const query = filter.toLowerCase().trim();
  const rows = report.agents.map((agent) => matches(agent, query));
  const selected = selection && rows[selection.index];
  const base = selected?.agent;
  const failures = selected?.failures.length ?? 0;
  const failedOnly =
    selection?.view === "tools" && !!selection.failedOnly && failures > 0;
  const calls = (failedOnly ? selected?.failures : selected?.tools) ?? [];
  const position = Math.max(
    0,
    calls.findIndex((call) => call.index === selection?.tool),
  );
  const current = selection?.view === "tools" ? calls[position] : undefined;
  const source = selection && sources?.[selection.index];
  const target = current?.index ?? (selection?.view === "work" && selection.index > 0 ? "work" : undefined);
  const part = source && source.revision !== undefined && target !== undefined ? source.path + ":" + target : undefined;
  // Standalone Eve sessions provide complete rows without a workbench provider.
  const [standalone] = useState(() => sources ? undefined : new QueryClient());
  const detail = useQuery({
    queryKey: ["activity-part", conversation, part, source?.revision],
    enabled: !!conversation && !!part,
    retry: false,
    queryFn: ({ signal }) => api<ActivityInspection>("conversations/" + encodeURIComponent(conversation!) +
      "?activity=1&part=" + encodeURIComponent(part!), { signal }),
  }, standalone);
  const expanded = part && !detail.error ? detail.data?.agents[0] : undefined;
  const agent = base && expanded && target === "work" ? { ...base, ...expanded, tools: base.tools } : base;
  const choose = (tool: number) => {
    if (selection) select({ ...selection, view: "tools", tool });
  };
  const agentTitle = agent?.assignments[0]?.title || name(agent?.name ?? "");
  const showSummary = selection?.view === "summary";
  const close = () => {
    select(undefined);
    requestAnimationFrame(() =>
      trigger.current?.focus({ preventScroll: true }),
    );
  };
  const selectedIndex = selected && selection?.index;
  useEffect(() => {
    if (selectedIndex === undefined) return;
    if (window.matchMedia("(max-width: 720px)").matches) {
      panel.current?.focus({ preventScroll: true });
    } else {
      const row = trigger.current;
      (showSummary ? row : row?.parentElement)?.scrollIntoView({
        block: "nearest",
      });
    }
  }, [selectedIndex, showSummary]);
  return (
    <section
      className={styles.inspector}
      data-open={!!selected}
      aria-label="Session activity"
      onKeyDown={(e) => {
        if (e.key === "Escape" && selected && !(e.target as HTMLElement).closest("dialog")) {
          e.stopPropagation();
          close();
        }
      }}
    >
      <div className={styles.master}>
        {metrics && (
          <UsageSummary
            metrics={metrics}
            open={showSummary}
            onClick={(e) => {
              trigger.current = e.currentTarget;
              select(showSummary ? undefined : { index: 0, view: "summary" });
            }}
          />
        )}
        <div className={styles.heading}>
          <h2>Agents</h2>
          {pending ? <small><ChatLoading inline>{remaining
            ? `${loaded} of ${expected} agents` : `${count(loaded, "agent")} loaded`}</ChatLoading></small> : <small>
            {count(
              rows.reduce((n, a) => n + a.tools.length, 0),
              "tool call",
            )}
          </small>}
        </div>
        {(report.agents.some((a) => a.tools.length > 5) ||
          loaded + remaining > 3) && (
          <div className={styles.search}>
            <Search size={16} aria-hidden />
            <input
              aria-label="Search agents and tools"
              placeholder="Search agents and tools"
              value={filter}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.stopPropagation();
                  setFilter("");
                  select(undefined);
                }
              }}
              onChange={(e) => {
                setFilter(e.target.value);
                select(undefined);
              }}
            />
            {filter && (
              <button
                aria-label="Clear search"
                onClick={() => {
                  setFilter("");
                  select(undefined);
                }}
              >
                <X size={14} />
              </button>
            )}
          </div>
        )}
        <div className={styles.agents}>
          {rows.map(({ agent, own, tools }, i) => {
            if (!own && !tools.length) return null;
            const title = agent.assignments[0]?.title;
            const role = name(agent.name);
            const failed = rows[i].failures.length;
            const working = [
              "running",
              "thinking",
              "calling",
              "compacting",
              "waiting on tasks",
            ].includes(agent.status);
            const active = i === selection?.index && !showSummary;
            return (
              <div className={styles.agent} key={i}>
                <button
                  className={styles.row}
                  aria-expanded={active}
                  onClick={(e) => {
                    trigger.current = e.currentTarget;
                    select(
                      active
                        ? undefined
                        : {
                            index: i,
                            view: own ? "work" : "tools",
                          },
                    );
                  }}
                >
                  <span className={styles.identity}>
                    <strong>{title || role}</strong>
                    <small>
                      {[
                        title && title.toLowerCase() !== role.toLowerCase() && role,
                        count(tools.length, "tool call"),
                        !own
                          ? tools[0].item.label ?? name(tools[0].item.name)
                          : agent.metrics &&
                            count(agent.metrics.requests, "model request"),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                      {failed > 0 && (
                        <span data-state="failed">
                          {" "}
                          · {count(failed, "failed call")}
                        </span>
                      )}
                    </small>
                  </span>
                  <span className={styles.rowUsage}>
                    {agent.metrics?.ownTokens !== undefined && (
                      <span
                        className={styles.hint}
                        title={
                          number(agent.metrics.ownTokens) +
                          " tokens in this agent’s own requests"
                        }
                      >
                        {compact.format(agent.metrics.ownTokens)} tokens
                      </span>
                    )}
                    <small
                      data-state={agent.status}
                      className={working ? styles.working : undefined}
                    >
                      {agent.status}
                    </small>
                  </span>
                  {active && calls.length ? (
                    <ChevronDown size={15} aria-hidden />
                  ) : (
                    <ChevronRight size={15} aria-hidden />
                  )}
                </button>
                {active && calls.length > 0 && (
                  <CallList
                    calls={calls}
                    current={current?.index}
                    choose={choose}
                  />
                )}
              </div>
            );
          })}
          {!filter && remaining > 0 && <Placeholders rows={remaining} />}
        </div>
        <p className={styles.empty}>No matching agents or tools.</p>
        {!!report.omitted && (
          <p>{count(report.omitted, "additional session")} omitted.</p>
        )}
      </div>
      {selected && agent && selection && (
        <aside
          ref={panel}
          tabIndex={-1}
          aria-label="Activity details"
          className={styles.panel}
        >
          <div className={styles.top}>
            <button className={styles.back} onClick={close}>
              <ArrowLeft size={15} />
              Agents
            </button>
            <button
              className={styles.close}
              onClick={close}
              aria-label="Close details"
            >
              <X size={16} />
            </button>
          </div>
          <div className={styles.title}>
            <h2>{showSummary ? "Tokens and context" : agentTitle}</h2>
            {!showSummary && agent.assignments[0]?.title && agentTitle.toLowerCase() !== name(agent.name).toLowerCase() && (
              <small>{name(agent.name)}</small>
            )}
          </div>
          {!showSummary && (
            <div className={styles.tabs}>
              <button
                aria-pressed={selection.view === "work"}
                onClick={() =>
                  select({ ...selection, view: "work", failedOnly: false })
                }
              >
                Overview
              </button>
              <button
                aria-pressed={selection.view === "tools"}
                onClick={() => select({ ...selection, view: "tools" })}
              >
                Tool calls ({selected.tools.length})
              </button>
              <button
                aria-pressed={selection.view === "usage"}
                onClick={() =>
                  select({ ...selection, view: "usage", failedOnly: false })
                }
              >
                Usage
              </button>
            </div>
          )}
          {current && (
            <CallNavigation
              calls={calls}
              position={position}
              choose={choose}
              failures={failures < selected.tools.length ? failures : 0}
              failedOnly={failedOnly}
              toggle={() =>
                select({
                  ...selection,
                  failedOnly: !failedOnly,
                  tool: current.index,
                })
              }
            />
          )}
          <div
            className={styles.body}
            key={[selection.index, selection.view, current?.index].join("/")}
          >
            {!showSummary && selection.view !== "usage" && agent.failure && (
              <FailureDetail failure={agent.failure} />
            )}
            {part && detail.error ? (
              <p role="alert">Details unavailable. <button onClick={() => void detail.refetch()}>Retry</button></p>
            ) : part && !expanded ? (
              <ChatLoading>Loading details…</ChatLoading>
            ) : current ? (
              <ToolDetail tool={expanded?.tools[0] ?? current.item} conversation={conversation} />
            ) : showSummary || selection.view === "usage" ? (
              agent.metrics ? (
                <UsageDetails
                  agents={report.agents}
                  metrics={agent.metrics}
                  scope={
                    showSummary
                      ? "Chat"
                      : selection.index === 0
                        ? "Lead"
                        : "Specialist"
                  }
                />
              ) : (
                <p>No token usage reported.</p>
              )
            ) : selection.view === "work" ? (
              selection.index === 0 ? (
                <div className={styles.breakdown}>
                  <dl>
                    <div><dt>Status</dt><dd data-state={agent.status}>{agent.status}</dd></div>
                    <div><dt>Tool calls</dt><dd>{agent.tools.length}</dd></div>
                    <div><dt>Delegations</dt><dd>{agent.tools.filter(t => t.delegation).length}</dd></div>
                    <div><dt>Failed calls</dt><dd>{agent.tools.filter(t => t.status === "failed").length}</dd></div>
                  </dl>
                </div>
              ) : !agent.assignments.length ? (
                <p>
                  {agent.status === "unavailable"
                    ? "Session history is unavailable."
                    : "No assignment recorded yet."}
                </p>
              ) : (
                <>
                  {agent.description && <div className={styles.assignment}>
                    <InspectionValue title="Role" text={agent.description} lines={3} />
                  </div>}
                  {agent.assignments.map((task, i) => {
                    const caller = task.caller ? name(task.caller) : "Caller unknown";
                    const recipient = name(agent.name);
                    return <div className={styles.assignment} key={i}>
                      <small>{caller} → {recipient}{task.start && " · " + new Date(task.start).toLocaleTimeString()}</small>
                      <InspectionValue title="Assignment" text={task.question} lines={6}
                        detail={task.questionDetail} conversation={conversation}
                        notice={task.question ? undefined : "No assignment text recorded."} />
                      <small>{recipient} → {caller}{task.end && " · " + new Date(task.end).toLocaleTimeString()}</small>
                      <InspectionValue title="Response" text={task.answer} lines={12}
                        detail={task.answerDetail} conversation={conversation}
                        notice={task.notice ?? (!task.answer ? "No response recorded." : undefined)} />
                      {task.original && <details>
                        <summary>Original delegation details</summary>
                        <InspectionValue title="Delivered message" text={task.original} lines={6}
                          markdown={false} detail={task.originalDetail} conversation={conversation} />
                      </details>}
                    </div>;
                  })}
                </>
              )
            ) : (
              <p>
                {agent.status === "unavailable"
                  ? "Session history is unavailable."
                  : "No visible tool calls."}
              </p>
            )}
          </div>
        </aside>
      )}
    </section>
  );
}
export function ChannelActivity({ id, optional }: { id: string; optional?: boolean }) {
  const query = useQuery(activityQuery(id));
  return <ActivityResults id={id} query={query} optional={optional} />;
}

type Results = { id: string; query: UseQueryResult<ActivityReport> };

export function ActivityPage({ id, agent, query }: Results & { agent?: string }) {
  return <div className="chat-pane">
    <div className="chat-toolbar">
      <div className="chat-session-title"><h1>Activity</h1>{agent && <small>{agent}</small>}</div>
      <a href="#conversation">Back to chat</a>
    </div>
    <div className="chat-scroll"><div className="chat-column">
      <ActivityResults id={id} query={query} />
    </div></div>
  </div>;
}

function ActivityResults({ id, query, optional }: Results & { optional?: boolean }) {
  const { data, error, refetch } = query;
  const denied = error && Number((error as { status?: number }).status) < 500;
  if (error && optional && (!data || denied)) return null;
  return <>
    {error && <p role="alert">Activity unavailable.{" "}
      <button className="retry" onClick={() => void refetch()}>Retry</button>
    </p>}
    {data && !denied ?
      <ActivityInspector key={id} report={data} sources={data.rows} conversation={id}
        pending={!error && data.omitted === undefined} /> :
      !error && <div className={styles.inspector}>
        <div className={styles.heading}><h2>Agents</h2><small><ChatLoading inline>Loading activity…</ChatLoading></small></div>
        <div className={styles.agents}><Placeholders rows={3} /></div>
      </div>}
  </>;
}

function Placeholders({ rows }: { rows: number }) {
  return Array.from({ length: Math.min(3, rows) }, (_, i) =>
    <div key={i} className={styles.skeleton} aria-hidden="true" />);
}
