"use client";
import { useState } from "react";
import { CallContext } from "../runs/call-context";
import { callContext } from "../../lib/call-context";
import { RequestUsage } from "../runs/request-usage";
import { requestAfterCall } from "../../lib/request-usage";
import { call, runs, type SessionView, deliveries, reply } from "eve/events";
import { type EveToolPart } from "eve/react";
import type { AgentCallSession, ConversationState } from "eve/client";
import { Markdown } from "../markdown";

function readable(value: unknown): string {
  if (typeof value === "string") return value;
  return JSON.stringify(value, null, 2) ?? "";
}

function ResearchTurn({
  child,
  agents,
  runsHref,
  callId,
}: {
  child: AgentCallSession;
  agents: ConversationState["agents"];
  runsHref?: string;
  callId: string;
}) {
  const observation = agents[child.sessionId]?.observation;
  if (
    !observation ||
    observation.status === "not-followed" ||
    observation.status === "unavailable"
  )
    return <p>Assignment unavailable.</p>;
  const view = observation.conversation.view;
  return (
    <>
      {observation.status === "interrupted" && (
        <p role="status">Observation interrupted.</p>
      )}
      {!child.turns.length && <p>Waiting for the assignment…</p>}
      {child.turns.map(({ turnId, sharedWith }) => {
        if (sharedWith.some((id) => id < callId))
          return <p key={turnId}>Shared with another assignment.</p>;
        const question = deliveries(view, { turnId })
          .flatMap(
            (row) =>
              row.parts?.flatMap((p) => (p.kind === "text" ? [p.text] : [])) ??
              [],
          )
          .join("\n");
        const answer = reply(view, turnId)
          .flatMap((p) =>
            p.kind === "text"
              ? [String(p.value)]
              : p.kind === "result"
                ? [readable(p.value)]
                : [],
          )
          .join("\n");
        return (
          <section key={turnId}>
            <strong>Assignment</strong>
            <Markdown text={question} />
            {answer && (
              <>
                <strong>Answer</strong>
                <Markdown text={answer} />
              </>
            )}
            {runsHref && (
              <a
                href={
                  runsHref +
                  "/" +
                  encodeURIComponent(child.sessionId + "--" + turnId)
                }
              >
                View run
              </a>
            )}
          </section>
        );
      })}
    </>
  );
}

export function ChatCall({
  part,
  childrenSent,
  names,
  agents,
  runsHref,
  view,
}: {
  view: SessionView;
  part: EveToolPart;
  childrenSent: readonly AgentCallSession[];
  names: string[];
  agents: ConversationState["agents"];
  runsHref?: string;
}) {
  const [open, setOpen] = useState(false);
  const observation = open && call(view, part.callId);
  const next =
    observation &&
    requestAfterCall(runs(view, { turnId: observation.turnId }), observation);
  return (
    <details
      className="chat-call"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>
        {names.join(", ") || part.label || part.name}{" "}
        <small>{part.state}</small>
      </summary>
      {open && (
        <div>
          {childrenSent.length ? (
            childrenSent.map((child) => (
              <ResearchTurn
                key={child.sessionId}
                child={child}
                agents={agents}
                callId={part.callId}
                runsHref={runsHref}
              />
            ))
          ) : (
            <>
              {part.input !== undefined && (
                <>
                  <strong>Input</strong>
                  <pre>{readable(part.input)}</pre>
                </>
              )}
              {part.output !== undefined && (
                <>
                  <strong>Result</strong>
                  {typeof part.output === "string" ? (
                    <Markdown text={part.output} />
                  ) : (
                    <pre>{readable(part.output)}</pre>
                  )}
                </>
              )}
              {part.error && <p role="alert">{part.error.message}</p>}
            </>
          )}
          {next && next.usage ? (
            <RequestUsage
              counts={next.usage}
              title="Next model request · tokens"
            />
          ) : (
            observation &&
            observation.endedAt && (
              <p>No subsequent request usage recorded in this turn.</p>
            )
          )}
          {observation && observation.endedAt && (
            <CallContext load={() => callContext(view, observation)} />
          )}
        </div>
      )}
    </details>
  );
}
