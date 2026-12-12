"use client";
import { useState } from "react";
import { CallContext } from "./call-context";
import { callContext } from "../lib/call-context";
import { RequestUsage } from "./request-usage";
import { requestAfterCall } from "../lib/request-usage";
import { call, runs, type SessionView, deliveries, reply } from "eve/events";
import { useEveAgent, type EveToolPart } from "eve/react";
import type { AgentCallSession } from "eve/client";
import { Markdown } from "./markdown";

function readable(value: unknown): string {
  if (typeof value === "string") return value;
  return JSON.stringify(value, null, 2) ?? "";
}

function ResearchTurn({ child, baseUrl, runsHref }: {
  child: AgentCallSession; baseUrl?: string; runsHref?: string;
}) {
  const agent = useEveAgent({ baseUrl, initialSession: { sessionId: child.sessionId, streamIndex: 0 }, resume: true, followAgents: false });
  if (agent.error) return <p role="alert">{agent.error.message}</p>;
  const sent = new Set(child.deliveries.map(row => row.deliveryId));
  const rows = deliveries(agent.view).filter(row => sent.has(row.deliveryId));
  return <>{rows.length === 0 && <p role="status">Waiting for the assignment…</p>}
    {rows.map(row => {
      const question = row.parts?.flatMap(p => p.kind === "text" ? [p.text] : []).join("\n") || "";
      const answer = row.turnId && reply(agent.view, row.turnId).flatMap(p => p.kind === "text" && typeof p.value === "string" ? [p.value] : []).join("\n");
      return <section key={row.deliveryId}>
        <strong>Assignment</strong><Markdown text={question.replace(/^You are the subagent [\s\S]*?\nCaller message:\n/, "")}/>
        {answer && <><strong>Answer</strong><Markdown text={answer}/></>}
        {runsHref && row.turnId && <a href={runsHref + "/" + encodeURIComponent(child.sessionId + "--" + row.turnId)}>View run</a>}
      </section>;
    })}</>;
}

export function ChatCall({ part, childrenSent, names, baseUrl, runsHref, view }: {
  view: SessionView; part: EveToolPart; childrenSent: readonly AgentCallSession[]; names: string[]; baseUrl?: string; runsHref?: string;
}) {
  const [open, setOpen] = useState(false);
  const observation = open && call(view, part.callId);
  const next = observation && requestAfterCall(runs(view, { turnId: observation.turnId }), observation);
  return <details className="chat-call" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{names.join(", ") || part.label || part.name} <small>{part.state}</small></summary>
    {open && <div>{childrenSent.length ? childrenSent.map(child => <ResearchTurn key={child.sessionId} child={child} baseUrl={baseUrl} runsHref={runsHref}/>) :
      <>{part.input !== undefined && <><strong>Input</strong><pre>{readable(part.input)}</pre></>}
        {part.output !== undefined && <><strong>Result</strong>{typeof part.output === "string" ? <Markdown text={part.output}/> : <pre>{readable(part.output)}</pre>}</>}
        {part.error && <p role="alert">{part.error.message}</p>}</>}
      {next && next.usage ? <RequestUsage counts={next.usage} title="Next model request · tokens"/> : observation && observation.endedAt && <p>No subsequent request usage recorded in this turn.</p>}
      {observation && observation.endedAt && <CallContext load={() => callContext(view, observation)}/>}</div>}
  </details>;
}
