import { useMemo, useState } from "react";
import { ArrowRight, Bot, ChevronRight, GitBranch } from "lucide-react";
import type { Activity, Run } from "@melon/agent-contract";
import { data, duration, humanize, type Entry } from "../../lib/activity";
import { type ExecutionNode, projectExecution } from "../../lib/execution";
import type { ActivityFocus } from "./activity";
import { RequestUsage } from "./request-usage";
import { Badge } from "../ui/badge";

type Inspect = (focus: ActivityFocus) => void;

function count(n: number, label: string) {
  return n.toLocaleString() + " " + label + (n === 1 ? "" : "s");
}

function Usage({ usage }: { usage: ExecutionNode["usage"] }) {
  if (usage.tokens == null) return null;
  return (
    <details className="exec-usage">
      <summary>{count(usage.tokens, "token")} <ChevronRight size={14} /></summary>
      <RequestUsage counts={usage} title="Reported model usage" />
    </details>
  );
}

function ToolGroups({ calls, group, inspect, open }: {
  calls: Entry[]; group: string; inspect: Inspect; open: boolean;
}) {
  const groups = [...Map.groupBy(calls, c => c.tool)].sort((a, b) => b[1].length - a[1].length);
  return (
    <details className="exec-tools" open={open}>
      <summary><ChevronRight size={14} />{count(calls.length, "tool call")}</summary>
      {groups.map(([name, rows]) => {
        const issues = rows.filter(r => r.status === "failed" || r.status === "interrupted");
        const running = rows.filter(r => r.status === "running");
        const target = issues.at(-1) ?? running.at(-1) ?? rows.at(-1)!;
        const statuses = [...Map.groupBy([...issues, ...running], r => r.status)]
          .map(([status, entries]) => entries.length + " " + status);
        return (
          <button key={name} onClick={() => inspect({ group, tool: name, entry: target.id })}>
            <span>{humanize(name)}</span>
            <span className="exec-bar" aria-hidden="true">
              <i style={{ width: (100 * rows.length / calls.length) + "%" }} />
            </span>
            <strong>{rows.length}</strong>
            <small data-state={target.status}>{statuses.join(" · ")}</small>
            <ChevronRight size={14} />
          </button>
        );
      })}
    </details>
  );
}

function Participant({ node, inspect, single }: { node: ExecutionNode; inspect: Inspect; single: boolean }) {
  const calls = node.entries.filter(r => r.tool);
  const records = node.entries.flatMap(r => r.events).map(data);
  const attempts = new Set(records.map(e => e.attempt).filter(Boolean)).size;
  const model = records.find(e => e.model)?.model;
  const role = node.role === "lead" ? "Lead agent" : node.role === "delegate" ? "Subagent" : "Model session";
  const Icon = node.role === "delegate" ? GitBranch : Bot;
  const latest = node.entries.at(-1);
  const entry = node.entries.findLast(r => r.status === "failed") ?? latest;
  return (
    <article className="exec-person">
      <header>
        <span className="exec-icon"><Icon size={18} /></span>
        <div>
          <h3>{role}{node.role === "session" && node.label !== "Run" && " · " + node.label}</h3>
          {node.role !== "session" && <p>{node.objective || node.label}</p>}
        </div>
        {(!single || node.status !== "incomplete") && <Badge status={node.status} />}
        <button className="definition-link" onClick={() => inspect({ group: node.id, entry: entry?.id })}>
          View activity <ArrowRight size={14} />
        </button>
      </header>
      <div className="exec-stats">
        {model && <span>{String(model)}</span>}
        {node.elapsed > 0 && <span>{duration(node.elapsed)}</span>}
        {attempts > 1 && <span>{count(attempts, "attempt")}</span>}
        {node.usage.steps > 0 && <span>{count(node.usage.steps, "model step")}</span>}
        <Usage usage={node.usage} />
      </div>
      {calls.length > 0 && <ToolGroups calls={calls} group={node.id} inspect={inspect} open={single} />}
      {node.children.length > 0 && <div className="exec-children">
        {node.children.map(child => <Participant key={child.id} node={child} inspect={inspect} single={false} />)}
      </div>}
    </article>
  );
}

export function ExecutionView({ run, items, inspect }: {
  run: Run; items: Activity[]; inspect: Inspect;
}) {
  const live = run.status === "running" || run.status === "queued";
  const { roots, agents, usage, continuation } = useMemo(() => projectExecution(items, live), [items, live]);
  const [order, sort] = useState("time");
  const [query, search] = useState("");
  const many = roots.length > 5;
  const matches = (n: ExecutionNode): boolean =>
    [n.label, n.objective, ...n.entries.map(e => e.tool)].join(" ").toLowerCase().includes(query.toLowerCase()) ||
    n.children.some(matches);
  const list = roots.filter(n => !many || !query || matches(n)).sort((a, b) =>
    order === "tokens" ? (b.inclusive.tokens ?? 0) - (a.inclusive.tokens ?? 0)
      : Number(b.role === "lead") - Number(a.role === "lead") ||
        a.entries[0].time.localeCompare(b.entries[0].time));
  return (
    <section className="execution" aria-label="Run execution">
      {continuation && (
        <button className="definition-link exec-resumed" onClick={() => inspect({ entry: continuation.id + "/" + continuation.id })}>
          {data(continuation).kind === "recovery" ? "Automatically resumed" : "Resumed"} at {new Date(continuation.time).toLocaleTimeString()}
          <ArrowRight size={14} />
        </button>
      )}
      {agents.length > 1 && <div className="exec-stats">
        <strong>{count(agents.length, "model session")}</strong>
        <Usage usage={usage} />
      </div>}
      {many && <div className="exec-controls">
        <input type="search" aria-label="Find a session or tool" placeholder="Find a session or tool…"
          value={query} onChange={e => search(e.target.value)} />
        <select aria-label="Order sessions" value={order} onChange={e => sort(e.target.value)}>
          <option value="time">Start time</option>
          <option value="tokens">Most tokens</option>
        </select>
      </div>}
      {list.map(node => <Participant key={node.id} node={node} inspect={inspect} single={agents.length === 1} />)}
      {many && !list.length && <p>No matching sessions.</p>}
      {!roots.length && (
        !items.length ? <p>{live ? "Waiting for activity…" : "No recorded activity."}</p> :
          <p>{live ? "No model session yet." : "No model session recorded."} <button className="result-link" onClick={() => inspect({})}>View activity</button></p>
      )}
    </section>
  );
}
