"use client";

import { useEffect, useRef, useState } from "react";
import { Markdown } from "../markdown";
import { ChannelActivity, UsageHint } from "./activity-inspector";
import type {
  Definition,
  InspectedConversation,
  Run,
} from "@melon/agent-contract";
import {
  ChevronRight,
  ExternalLink,
  LockKeyhole,
  RefreshCw,
  Play,
  Square,
} from "lucide-react";
import { Button } from "../ui/button";
import styles from "./conversation-footer.module.css";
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
  const [inspection, inspect] = useState<InspectedConversation>();
  const [turns, setTurns] = useState<Run[]>([]);
  const [failure, fail] = useState("");
  const [pending, setPending] = useState(false);
  const [controlError, setControlError] = useState("");
  const [disconnected, disconnect] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [activityRevision, bumpActivity] = useState(0);
  const [changed, markChanged] = useState(false);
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
    (d) =>
      d.id ===
      (inspection?.agentId ?? last?.agentId ?? initial ?? choices[0]?.id),
  );
  useEffect(() => {
    if (!id) return;
    const controller = new AbortController();
    async function read() {
      const data = await readWhenReady<Run[] | InspectedConversation>(
        "conversations/" + encodeURIComponent(id!),
        controller.signal,
        fail,
      );
      if (controller.signal.aborted) return;
      if (!Array.isArray(data)) {
        inspect(data);
        fail("");
        return;
      }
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
    setRefreshing(true);
    read()
      .catch((error) => {
        if (!controller.signal.aborted) {
          inspect(undefined);
          fail(
            error.status === 410
              ? "Session history is no longer available."
              : error.status === 413
                ? "This chat is too large to inspect."
                : "Chat unavailable. Check access and reopen.",
          );
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setRefreshing(false);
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
        timer = setTimeout(() => refresh((n) => n + 1), 3000);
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
  const inspecting = !!inspection;
  useEffect(() => {
    if (!id || (!inspecting && !active?.conversationId)) return;
    const stream = new EventSource("/api/conversations/" + encodeURIComponent(id) +
      (inspecting ? "?events=1" : "?activity=1&events=1"));
    stream.onerror = () => disconnect(true);
    stream.onopen = () => disconnect(false);
    stream.onmessage = () => inspecting ? markChanged(true) : bumpActivity(n => n + 1);
    return () => stream.close();
  }, [id, inspecting, active?.conversationId]);
  useEffect(() => {
    if (!changed || refreshing) return;
    markChanged(false);
    refresh(n => n + 1);
  }, [changed, refreshing]);
  if (agent && inspection && id) {
    const { source, label, messages, externalUrl, metrics, busy, control } = inspection;
    const stopping = control?.action === "stop";
    async function changeTurn() {
      if (!control || pending) return;
      setPending(true);
      setControlError("");
      try {
        const query = new URLSearchParams({ action: control.action, turn: control.turnId });
        await api("conversations/" + encodeURIComponent(id!) + "?" + query, {
          method: "POST", headers: { "x-melon-workbench": "dashboard" },
        });
        refresh(n => n + 1);
      } catch (error) {
        if ((error as {status?: number}).status === 409) refresh(n => n + 1);
        else setControlError("Couldn’t " + control.action + ". Refresh and try again.");
      } finally {
        setPending(false);
      }
    }
    return (
      <ChatSurface
        title={title}
        agentId={agent.id}
        agentsHref="/agents"
        runsHref="/runs"
        sessionId={id}
        recipient={agent}
        newSessionHref={"/chat/" + agent.id}
        subject={
          messages.find((m) => m.author === "participant")?.text || label
        }
        status={busy ? "busy" : "idle"}
        turnControl={
          <div className={styles.turn}>
            {controlError && <span role="alert">{controlError}</span>}
            {control && (
              <Button disabled={pending} onClick={changeTurn}
                title={stopping ? "Stop this turn and its active tasks" : "Continue in this thread. The response will appear in " + source}>
                {stopping ? <Square size={14} aria-hidden /> : <Play size={14} aria-hidden />}
                {stopping ? "Stop" : "Resume"}
              </Button>
            )}
          </div>
        }
        composer={
          <footer className={styles.footer}>
            <div className={styles.context}>
              <LockKeyhole size={16} aria-hidden />
              <div>
                <strong>{label}</strong>
                <span role="status">{disconnected ? "Reconnecting…" : busy ? "Working" : control ? "Stopped" : "Reply in " + source}</span>
              </div>
            </div>
            <div className={styles.actions}>
              {disconnected && <Button
                className={styles.refresh}
                aria-label="Refresh chat"
                title="Refresh chat"
                disabled={refreshing}
                onClick={() => refresh((n) => n + 1)}
              >
                <RefreshCw size={15} aria-hidden />
                <span>Refresh</span>
              </Button>}
              {externalUrl && (
                <Button asChild variant="primary">
                  <a href={externalUrl} target="_blank" rel="noreferrer">
                    Open in {source}
                    <ExternalLink size={15} aria-hidden />
                  </a>
                </Button>
              )}
            </div>
          </footer>
        }
        filesLabel="Workspace"
        files={
          agent.workspace && inspection.workspaceView && (
            <Documents
              agent={agent.id}
              run={inspection.workspaceView}
              scope="shared"
            />
          )
        }
        activityLabel={metrics && <UsageHint metrics={metrics} />}
        activity={<ChannelActivity id={id} revision={revision} />}
      >
        {!messages.length && <p>No visible messages yet.</p>}
        {messages.map(({ author, text }, i) => {
          const user = author === "participant";
          return (
            <article
              key={i}
              className={"chat-message " + (user ? "from-user" : "from-agent")}
            >
              <div className="chat-author">
                {user ? source + " participant" : agent.name}
              </div>
              {user ? (
                <p className="chat-user-text">{text}</p>
              ) : (
                <Markdown text={text} />
              )}
            </article>
          );
        })}
      </ChatSurface>
    );
  }
  if (agent?.channelOnly && !id) {
    return (
      <ChatSurface
        title={title}
        agentsHref="/agents"
        runsHref="/runs"
        newSessionHref={"/chat/" + agent.id}
        agentId={agent.id}
        recipient={agent}
        recipients={choices.map(d => ({ name: d.name, href: "/chat/" + d.id }))}
        subject=""
        status="idle"
        composer={<p className="chat-intro">Start or continue a thread in {agent.channelOnly.channel}. Open a chat here to review messages and activity.</p>}
      >{null}</ChatSurface>
    );
  }
  if (!agent?.conversation || (id && !last))
    return (
      <p role="status">
        {failure ||
          (id && !last ? "Opening chat…" : "Agent unavailable.")}{" "}
        {failure && (
          <button className="retry" onClick={() => refresh((n) => n + 1)}>
            Retry
          </button>
        )}{" "}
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
      subject={
        last?.subject ?? (last ? turnText(last.input, field).slice(0, 100) : "")
      }
      status={busy ? "busy" : "idle"}
      filesLabel="Workspace"
      files={
        id &&
        agent.workspace && (
          <Documents agent={agent.id} run={id} scope="conversation" />
        )
      }
      activity={
        last && (
          <>
            {id && last.conversationId && (
              <ChannelActivity id={id} revision={revision + activityRevision} optional />
            )}
            <section className="chat-recents">
              <h2>Execution history</h2>
              {turns.map((r, i) => (
                <a key={r.id} href={"/runs/" + r.id}>
                  Turn {i + 1} · {r.status} · {stamp(r.createdAt)}{" "}
                  <ChevronRight size={14} />
                </a>
              ))}
            </section>
          </>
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
