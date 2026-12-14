"use client";

import { useEffect, useRef, useState } from "react";
import type { Definition, Run } from "@melon/agent-contract";
import { ChevronRight } from "lucide-react";
import { Documents } from "../workspace/documents";
import { api, readWhenReady } from "../../lib/api";
import { stamp, turnText } from "../../lib/history";
import type { AgentView } from "../../views";
import { ChatSurface } from "./chat";
import { ChatComposer } from "./chat-composer";
import { RunResults } from "../runs/run-results";

// A restricted dashboard receives validated report projections only. The backend
// holds the Eve session, retry receipts and privileged tool activity.
export function Conversation({
  choices,
  title,
  initial,
  id,
  views,
}: {
  choices: Definition[];
  title: string;
  initial?: string;
  id?: string;
  views?: ReadonlyMap<string, AgentView>;
}) {
  const [turns, setTurns] = useState<Run[]>([]);
  const [failure, fail] = useState("");
  const [revision, refresh] = useState(0);
  const retry = useRef<
    { text: string; after?: string; id: string } | undefined
  >(undefined);
  const last = turns.at(-1);
  const active = turns.find(
    (t) => t.status === "running" || t.status === "queued",
  );
  const busy = !!active;
  const agent = choices.find(
    (d) => d.id === (last?.agentId ?? initial ?? choices[0]?.id),
  );
  useEffect(() => {
    if (!id) return;
    const controller = new AbortController();
    async function read() {
      const data = await readWhenReady<Run[]>(
        "conversations/" + encodeURIComponent(id!),
        controller.signal,
        fail,
      );
      if (!data.length) throw Error();
      if (
        data.some(
          (r) =>
            (r.conversationId ?? r.id) !== id || r.agentId !== data[0].agentId,
        )
      )
        throw Error();
      if (!controller.signal.aborted) {
        setTurns(data);
        fail("");
      }
    }
    read().catch(() => {
      if (!controller.signal.aborted)
        fail("Conversation unavailable. Check access and reopen.");
    });
    return () => controller.abort();
  }, [id, revision]);
  useEffect(() => {
    if (!active) return;
    const stream = new EventSource("/api/runs/" + active.id + "/stream");
    let timer: ReturnType<typeof setTimeout> | undefined;
    stream.onerror = () => {
      fail("Connection interrupted. Reconnecting…");
      // A closed EventSource never reconnects. Reconcile from the saved turn
      // before opening a fresh stream if the turn is still active.
      if (stream.readyState === EventSource.CLOSED)
        timer = setTimeout(() => refresh(n => n + 1), 3000);
    };
    stream.onopen = () => fail("");
    stream.onmessage = (event) => {
      if (JSON.parse(event.data).done) {
        stream.close();
        refresh((n) => n + 1);
      }
    };
    return () => {
      clearTimeout(timer);
      stream.close();
    };
  }, [active]);
  if (!agent?.conversation || (id && !last))
    return (
      <p role="status">
        {failure ||
          (id && !last ? "Opening conversation…" : "Agent unavailable.")}{" "}
        {failure && <button className="retry" onClick={() => refresh(n => n + 1)}>Retry</button>}{" "}
        <a href="/agents">Agents</a>
      </p>
    );
  const { field, placeholder } = agent.conversation;
  const href = "/chat/" + agent.id;
  return (
    <ChatSurface
      title={title}
      agentsHref="/agents"
      runsHref="/runs"
      newSessionHref={href}
      sessionId={id}
      agentId={agent.id}
      recipient={agent}
      recipients={choices.map((d) => ({ name: d.name, href: "/chat/" + d.id }))}
      subject={last?.subject ?? (last ? turnText(last.input, field).slice(0, 100) : "")}
      status={busy ? "busy" : "idle"}
      files={
        id &&
        agent.workspace && <Documents agent={agent.id} run={id} conversation />
      }
      activity={
        last && (
          <section className="chat-recents">
            <h2>Execution history</h2>
            {turns.map((r, i) => (
              <a key={r.id} href={"/runs/" + r.id}>
                Turn {i + 1} · {r.status} · {stamp(r.createdAt)}{" "}
                <ChevronRight size={14} />
              </a>
            ))}
          </section>
        )
      }
      composer={
        last && !last.conversationId ? (
          <p>
            Archived report ·{" "}
            <a className="result-link" href={href}>
              Start a new chat
            </a>
          </p>
        ) : last && !busy && last.status !== "completed" ? (
          <a href={href}>This turn ended early. Start a new chat.</a>
        ) : (
          <ChatComposer
            name={agent.name}
            placeholder={placeholder}
            error={failure}
            status={busy ? "busy" : "idle"}
            queue
            stop={
              active
                ? () => api("runs/" + active.id + "/cancel", { method: "POST" })
                : undefined
            }
            send={async (text) => {
              if (text.length < 2 || text.length > 8000)
                throw Error("Enter 2 to 8,000 characters.");
              if (
                retry.current?.text !== text ||
                retry.current.after !== last?.id
              )
                retry.current = {
                  text,
                  after: last?.id,
                  id: crypto.randomUUID(),
                };
              const key = retry.current.id;
              await api("runs", {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({
                  id: key,
                  agent: agent.id,
                  after: last?.id,
                  input: { [field]: text },
                }),
              });
              if (!id) window.location.assign("/s/" + key);
              else {
                const created = await api<Run>("runs/" + key);
                setTurns((current) =>
                  current.some((row) => row.id === key)
                    ? current
                    : [...current, created],
                );
                refresh((n) => n + 1);
              }
            }}
          />
        )
      }
    >
      {turns.map((r, index) => (
        <section key={r.id} data-turn={r.turnId}>
          <article className="chat-message from-user">
            <div className="chat-author">You</div>
            <p className="chat-user-text">
              {turnText(r.input, field) || "Original request unavailable."}
            </p>
          </article>
          <article className="chat-message from-agent">
            <div className="chat-author">
              {agent.name} ·{" "}
              <a href={"/runs/" + r.id}>
                Turn {index + 1} · {r.status}
              </a>
            </div>
            {r.result !== undefined ? (
              <RunResults
                view={views?.get(r.agentId)}
                runId={r.id}
                value={r.result}
              />
            ) : (
              <p role="status">
                {r.error ||
                  (r.status === "running" ? "Checking sources…" : r.status)}
              </p>
            )}
          </article>
        </section>
      ))}
    </ChatSurface>
  );
}
