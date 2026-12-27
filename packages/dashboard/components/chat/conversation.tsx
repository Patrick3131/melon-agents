"use client";

import { ChatLoading } from "./chat-loading";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { useTranscript, type Transcript } from "./chat-queries";
import { useConversationEvents } from "./use-conversation-events";
import { ToolRow } from "../../compact/tool-activity";
import { Markdown } from "../markdown";
import { collectionLink } from "../../lib/collections";
import { ChannelActivity, UsageHint } from "./activity-inspector";
import type { Definition } from "@melon/agent-contract";
import {
  ChevronRight,
  ExternalLink,
  Play,
  Square,
} from "lucide-react";
import { Button } from "../ui/button";
import styles from "./conversation-footer.module.css";
import { Documents } from "../workspace/documents";
import { api } from "../../lib/api";
import { stamp, turnText } from "../../lib/history";
import type { AgentView } from "../../views";
import { ScheduleChat } from "./schedule-chat";
import { chatTitle } from "../../lib/chat-navigation";
import { agentLabels, canChat, chatDraft } from "../../lib/directory";
import { teamLink } from "../../lib/teams";
import { ChatSurface } from "./chat";
import { ChatComposer } from "./chat-composer";
import { RunResults } from "../runs/run-results";

// A restricted dashboard receives validated report projections only. The backend
// holds the Eve session, retry receipts and privileged tool activity.
type Props = {
  choices: Definition[];
  title: string;
  team?: string;
  initial?: string;
  id?: string;
  views?: ReadonlyMap<string, AgentView>;
};

export function Conversation(props: Props & { query: ReturnType<typeof useTranscript> }) {
  const { id, choices, initial } = props;
  const { query } = props;
  const data = query.data;
  const runs = Array.isArray(data) ? data : undefined;
  const channel = !Array.isArray(data) ? data : undefined;
  const agentId = id ? channel?.agentId ?? runs?.[0]?.agentId : initial ?? (choices.length === 1 ? choices[0].id : undefined);
  const agent = choices.find(d => d.id === agentId);
  const busy = channel?.busy ?? !!runs?.some(t => t.status === "running" || t.status === "queued");
  const status = (query.error as { status?: number } | null)?.status;
  const unavailable = status === 410 ? "Session history is no longer available."
    : status === 413 ? "This chat is too large to inspect."
    : query.error && (!status || status >= 500) ? "Couldn’t load chat."
    : "Chat unavailable. Check access and reopen.";
  return (
    <>
      {!id && !initial && !agent ? (
        <section className="chat-choose">
          <h1>{choices.length ? "Choose an agent" : "No conversations available"}</h1>
          {choices.map(choice => <Link key={choice.id} href={"/chat/" + encodeURIComponent(choice.id)}>
            <span><strong>{choice.name}</strong>
              {choice.channelOnly && !choice.dashboardChat ? choice.description : starter(choice)}
            </span>
            <ChevronRight size={17} aria-hidden />
          </Link>)}
        </section>
      ) : id && !data && !query.error ? (
        <ChatLoading>{query.isPaused ? "Waiting for connection…" : query.failureCount ? "Reconnecting…" : "Opening chat…"}</ChatLoading>
      ) : !agent || (id && !data) ? (
        <p role="status">
          {unavailable}{" "}
          {id && <button className="retry" onClick={() => void query.refetch()}>Retry</button>}
        </p>
      ) : (
        <ConversationPane key={id ?? agent.id} {...props} delayed={!!query.error || query.isPaused} agent={agent} data={data} busy={busy} />
      )}
    </>
  );
}

function starter(agent: Definition) {
  const example = agent.example;
  const field = agent.conversation?.field;
  const input = field && example && typeof example === "object" && !Array.isArray(example) ? example[field] : null;
  return agent.channelOnly?.examples[0] || (typeof input === "string" && input.trim()) || "What can you help me with? Give me one example.";
}

function ConversationPane({ id, title, views, agent, data, busy, delayed, choices, team }: Props & {
  agent: Definition; data?: Transcript; busy: boolean; delayed: boolean;
}) {
  const router = useRouter();
  const params = useSearchParams();
  const draft = !id && params ? chatDraft(agent, params) : undefined;
  const client = useQueryClient();
  const inspection = Array.isArray(data) ? undefined : data;
  const turns = Array.isArray(data) ? data : [];
  const last = turns.at(-1);
  const active = turns.find(t => t.status === "running" || t.status === "queued");
  const [pending, setPending] = useState(false);
  const [controlError, setControlError] = useState("");
  const [failure, fail] = useState("");
  const retry = useRef<{ text: string; after?: string; id: string } | undefined>(undefined);
  const disconnected = useConversationEvents(id, agent.id, inspection, active);
  const [offset] = useState(() => team && id ? client.getQueryData<number | null>(["chat-offset", id]) : null);
  const reading = useRef(offset);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (team && id) client.setQueryData(["chat-offset", id], reading.current ?? null);
    };
  }, [client, id, team]);
  const refresh = () => client.invalidateQueries({ queryKey: ["conversation", id] });
  function sent(chat: string) {
    void client.invalidateQueries({ queryKey: ["chats", agent.id] });
    void client.invalidateQueries({ queryKey: ["activity-page"] });
    if (id) void refresh();
    else if (mounted.current) router.push(team ? teamLink(team, "chats", { chat }) : "/s/" + encodeURIComponent(chat));
  }
  useEffect(() => {
    if (!active) return;
    const stream = new EventSource("/api/runs/" + active.id + "/stream");
    const reload = () => void client.invalidateQueries({ queryKey: ["conversation", id] });
    let timer: ReturnType<typeof setInterval> | undefined;
    stream.onerror = () => {
      fail("Connection interrupted. Reconnecting…");
      timer ??= setInterval(reload, 5000);
    };
    stream.onopen = () => { clearInterval(timer); timer = undefined; fail(""); };
    stream.onmessage = event => {
      if (JSON.parse(event.data).done) {
        stream.close();
        reload();
        void client.invalidateQueries({ queryKey: ["chats", agent.id] });
        void client.invalidateQueries({ queryKey: ["results", agent.id] });
        void client.invalidateQueries({ queryKey: ["schedules", agent.id] });
        void client.invalidateQueries({ queryKey: ["status", agent.id] });
      }
    };
    return () => { clearInterval(timer); stream.close(); };
  }, [active?.id, id, client, agent.id]);
  const recipients = team && !id && canChat(agent) ? choices.filter(canChat) : [];
  const names = agentLabels(recipients);
  const shared = {
    team,
    offset,
    rememberOffset: (value: number | null) => { reading.current = value; },
    recipientPicker: team && recipients.length > 1 && <label className={styles.recipient}>To
      <select aria-label="Chat recipient" value={agent.id}
        onChange={event => router.push(teamLink(team, "chats", { agent: event.target.value }))}>
        {recipients.map(a => <option key={a.id} value={a.id}>{names.get(a.id)}</option>)}
      </select>
    </label>,
    recentWork: !team && !id && <Link className="result-link" href={"/activity?type=chats&agent=" + encodeURIComponent(agent.id)}>View chats with {agent.name}</Link>,
    workspace: agent.workspace && !agent.sharedWorkspace && id && !inspection
      ? (fragment: string) => <Documents agent={agent.id} run={id} scope="conversation" fragment={fragment} /> : undefined,
  };
  async function sendMessage(text: string, scheduleMode?: "continue" | "new", steer=false, key?:string) {
    if (key || retry.current?.text !== text) retry.current = { text, id: key ?? crypto.randomUUID() };
    const path = id ? "/" + encodeURIComponent(id) + "?action=send" : "?agent=" + encodeURIComponent(agent.id);
    const result = await api<{ id: string }>("conversations" + path, {
      method: "POST",
      headers: { "content-type": "application/json", "x-melon-workbench": "dashboard" },
      body: JSON.stringify({ text, key: retry.current.id, scheduleMode, turnPolicy: steer ? "steer" : "queue" }),
    });
    retry.current = undefined;
    sent(result.id);
  }

  if (inspection && id) {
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
        void refresh();
      } catch (error) {
        if ((error as {status?: number}).status === 409) void refresh();
        else setControlError("Couldn’t " + control.action + ". Please try again.");
      } finally {
        setPending(false);
      }
    }
    return (
      <ChatSurface
        title={title}
        agentId={agent.id}
        sessionId={id}
        recipient={agent}
        subject={
          chatTitle(messages.find((m) => m.author !== "agent")?.text || label)
        }
        status={busy ? "busy" : "idle"}
        turnControl={
          <div className={styles.turn}>
            {(agent.workspaceSchedules || inspection.scheduleDestination) && !inspection.readOnly && !inspection.scheduled &&
              <ScheduleChat workspace={agent.workspaceSchedules?.audience} destination={inspection.scheduleDestination} send={sendMessage} busy={busy} />}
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
        composer={inspection.readOnly ? (
          <p className="chat-intro">{source} · Read only here. Continue in the original app.</p>
        ) : inspection.scheduled ? (
          <p className="chat-intro">Scheduled result · Read-only</p>
        ) : <ChatComposer name={agent.name} status={busy ? "busy" : "idle"}
            placeholder={externalUrl ? "Continue this " + source + " thread…" : undefined}
            hint={<span className={styles.hint}>
              {disconnected || delayed ? (
                <span role="status">Reconnecting…</span>
              ) : busy ? <ChatLoading inline>Working…</ChatLoading> : null}
              {externalUrl ? (
                <a href={externalUrl} target="_blank" rel="noreferrer" title={"Open " + label}>
                  Replies also appear in {source} <ExternalLink size={12} aria-hidden />
                </a>
              ) : "Dashboard only"}
            </span>}
            queue draftAgent={agent.id} draftKey={"melon:draft:" + agent.id + ":" + id} send={(text,steer,key) => sendMessage(text,undefined,steer,key)} />
        }
        {...shared}
        activityLabel={metrics && <UsageHint metrics={metrics} />}
        activity={<ChannelActivity id={id} />}
      >
        {!messages.length && <p>No visible messages yet.</p>}
        {messages.map(({ author, text, tool, turnId, assignment, recordLink }, i) => {
          if (assignment) return <details className={styles.assignment} data-turn={turnId} key={i}>
            <summary>{assignment.name} · {assignment.answer ? "View exchange" : assignment.state}</summary>
            <strong>Assignment</strong><p>{assignment.question}</p>
            {assignment.answer && <><strong>Response</strong><p>{assignment.answer}</p></>}
          </details>;
          if (recordLink) {
            const href = team && agent.resources?.some(r => r.id === recordLink.resource && !r.folder)
              ? teamLink(team, "tables", { agent: agent.id, view: recordLink.resource, record: recordLink.record })
              : collectionLink([agent], agent.id, recordLink.resource, recordLink.record);
            return href ? <Link className="result-link" href={href} data-turn={turnId} key={i}>{recordLink.label}</Link> : null;
          }
          if (tool) {
            const failed = tool.state === "failed" || tool.state === "rejected" || tool.state === "blocked";
            return failed && tool.serviceId && agent.hasProviderTools && !inspection.scheduled
              ? <div key={i}><ToolRow tool={tool} />
                  <Link prefetch={false} className="result-link"
                    href={(team ? teamLink(team, "members", { agent: agent.id }) : "/agents/" + encodeURIComponent(agent.id)) +
                      "#connections/" + encodeURIComponent(tool.serviceId)}>
                    Check {agent.name}’s dashboard connection
                  </Link>
                </div>
              : <ToolRow key={i} tool={tool} />;
          }
          const user = author !== "agent";
          return (
            <article
              data-turn={turnId}
              key={i}
              className={"chat-message " + (user ? "from-user" : "from-agent")}
            >
              <div className="chat-author">
                {author === "operator" ? "Dashboard operator" : user ? source + " participant" : agent.name}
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
  if ((agent.channelOnly || agent.dashboardChat) && !id) {
    return (
      <ChatSurface
        title={title}
        agentId={agent.id}
        recipient={agent}
        {...shared}
        subject=""
        status="idle"
        composer={agent.dashboardChat ? (
          <ChatComposer key={draft?.href} draft={draft} acceptRecord={!draft} name={agent.name} status="idle" draftAgent={agent.id} draftKey={"melon:draft:" + agent.id + ":new"}
            starter={starter(agent)} send={text => sendMessage(text)} />
        ) : <p className="chat-intro">Start or continue a thread in {agent.channelOnly?.channel}. Select a conversation to review its messages and activity.</p>}
      >{null}</ChatSurface>
    );
  }
  if (!agent.conversation) return <p role="status">Agent unavailable.</p>;
  const { field, placeholder } = agent.conversation;
  const href = team ? teamLink(team, "chats", { agent: agent.id }) : "/chat/" + agent.id;
  return (
    <ChatSurface
      title={title}
      sessionId={id}
      agentId={agent.id}
      recipient={agent}
      subject={
        chatTitle(last?.subject ?? (last ? turnText(last.input, field).slice(0, 100) : ""))
      }
      status={busy ? "busy" : "idle"}
      {...shared}
      activity={
        !id ? null : last && (
          <>
            {id && last.conversationId && (
              <ChannelActivity id={id} optional />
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
            <Link className="result-link" href={href}>
              Start a new chat
            </Link>
          </p>
        ) : last && !busy && last.status !== "completed" ? (
          <Link href={href}>This turn ended early. Start a new chat.</Link>
        ) : (
          <ChatComposer
            key={draft?.href} draft={draft}
            draftAgent={agent.id} draftKey={"melon:draft:" + agent.id + ":" + (id ?? "new")}
            name={agent.name}
            starter={id ? undefined : starter(agent)}
            placeholder={id ? undefined : placeholder}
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
              sent(key);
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
