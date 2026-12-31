"use client";

import { ChatLoading } from "./chat-loading";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { refreshHistory } from "../runs/use-activity-page";
import { refreshAfterWork, useChatRead, useTranscript, type Transcript } from "./chat-queries";
import { useConversationEvents } from "./use-conversation-events";
import { ToolRow } from "../../compact/tool-activity";
import { linkedText, Markdown } from "../markdown";
import { ChannelActivity, UsageHint } from "./activity-inspector";
import type { Definition, InspectedConversation } from "@melon/agent-contract";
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
import { scheduleExample } from "../../lib/schedules";
import { ScheduleChat } from "./schedule-chat";
import { chatTitle } from "../../lib/chat-navigation";
import { agentLabels, canChat, chatDraft } from "../../lib/directory";
import { scopedPath, teamLink, workspaceFileHref } from "../../lib/teams";
import { useLinkedRecord } from "./result-item";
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

type ChatFile = {database?:string;label:string;view:string;path:string;asset?:string;unavailable:boolean};
function ChangedFiles({agent,id,team,busy}: {agent:string;id:string;team:string;busy:boolean}) {
  const [offset,setOffset] = useState(0);
  const {data,isError} = useChatRead<{files:ChatFile[];next?:number}>(
    ["conversation-files",agent,id,offset,busy],
    "workspaces/"+encodeURIComponent(agent)+"?conversationFiles="+encodeURIComponent(id)+"&offset="+offset,
    {enabled:!busy,staleTime:0},
  );
  if (isError || !data || (!offset && !data.files.length && !data.next)) return null;
  const folders = new Map<string,ChatFile[]>();
  for (const file of data.files) {
    const directory = [file.label,...file.path.split("/").slice(0,-1)].join(" / ");
    if (!folders.has(directory)) folders.set(directory,[]);
    folders.get(directory)!.push(file);
  }
  return <details className={styles.assignment}>
    <summary>Files changed in this chat</summary>
    {Array.from(folders,([directory,files])=>
      <div key={directory} className={styles.outputs}>
        <strong>{directory}</strong>
        {files.map(({view,path,asset,unavailable,database})=>
          unavailable ? <span key={asset}>{path.split("/").at(-1)} · Unavailable</span> :
            <Link key={asset ?? view+"/"+path} className="result-link" prefetch={false}
              href={database ? teamLink(team,"tables",{agent,view,database}) : teamLink(team,"files",{agent,view,file:path,asset})}>{path.split("/").at(-1)}</Link>)}
      </div>)}
    {offset>0 && <button onClick={()=>setOffset(offset-50)}>Previous files</button>}
    {data.next!==undefined && <button onClick={()=>setOffset(data.next!)}>More files</button>}
  </details>;
}

function ReadOnlyChat({ inspection, agent, team }: {
  inspection: InspectedConversation; agent: Definition; team?: string;
}) {
  const links = inspection.messages.flatMap(({recordLink}) =>
    recordLink && agent.resources?.some(r => r.id === recordLink.resource && !r.folder) ? [recordLink] : []);
  // Only offer a shortcut when it names a single, readable item with an available recipient.
  const link = links.length === 1 ? links[0] : undefined;
  const { table, pending } = useLinkedRecord(agent.id, link?.resource ?? "", link?.record);
  const item = table && table.recipients?.length && table.items?.find(row => row.id === link?.record);
  return <div className={styles.readOnly}>
    <span>{inspection.source} · Read only here. {inspection.externalUrl ?
      <a target="_blank" rel="noreferrer" href={inspection.externalUrl}>Reply in {inspection.source} <ExternalLink size={12}/></a>
      : "Reply in the app that started this chat."}</span>
    {item && link ?
      <Link prefetch={false} href={teamLink(team ?? "", "tables", {
        agent:agent.id, view:link.resource, record:item.id, draft:item.id,
      })}>Ask about “{item.title}”</Link> :
      (!link || !pending) && canChat(agent) && <Link prefetch={false} href={teamLink(team ?? "", "chats", {agent:agent.id})}>
        Start a separate chat with {agent.name}
      </Link>}
  </div>;
}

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
  const workspaceHref = (path: string) => workspaceFileHref(team ?? "", [agent], agent.id, path);
  const inspection = Array.isArray(data) ? undefined : data;
  const turns = Array.isArray(data) ? data : [];
  const last = turns.at(-1);
  const active = turns.find(t => t.status === "running" || t.status === "queued");
  const [pending, setPending] = useState(false);
  const [controlError, setControlError] = useState("");
  const [failure, fail] = useState("");
  const retry = useRef<{ text: string; after?: string; id: string } | undefined>(undefined);
  const disconnected = useConversationEvents(id, agent.id, inspection, active);
  const [offset] = useState(() => id ? client.getQueryData<number | null>(["chat-offset", id]) : null);
  const reading = useRef(offset);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (id) client.setQueryData(["chat-offset", id], reading.current ?? null);
    };
  }, [client, id]);
  const refresh = () => client.invalidateQueries({ queryKey: ["conversation", id] });
  function sent(chat: string) {
    refreshHistory(client, agent.id);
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
        refreshAfterWork(client, agent.id);
      }
    };
    return () => { clearInterval(timer); stream.close(); };
  }, [active?.id, id, client, agent.id]);
  const scheduling = !id && !draft && params?.get("intent") === "schedule" && agent.scheduling?.state === "ready";
  const draftId = id ?? (scheduling ? "schedule" : "new");
  const suggestion = scheduling ? scheduleExample() : starter(agent);
  const recipients = !id && canChat(agent) ? choices.filter(a => canChat(a) && (!scheduling || a.scheduling?.state === "ready")) : [];
  const names = agentLabels(recipients);
  const schedulesHref = scopedPath("/schedules", team, {agent:agent.id});
  const shared = {
    team, scheduling,
    offset,
    rememberOffset: (value: number | null) => { reading.current = value; },
    recipientPicker: recipients.length > 1 && <label className={styles.recipient}>To
      <select aria-label="Chat recipient" value={agent.id}
        onChange={event => router.push(teamLink(team ?? "", "chats", { agent: event.target.value, intent:scheduling ? "schedule" : undefined }))}>
        {recipients.map(a => <option key={a.id} value={a.id}>{names.get(a.id)}</option>)}
      </select>
    </label>,
    recentWork: scheduling ? <Link className="result-link" href={schedulesHref}>View existing schedules</Link> : !team && !id && <Link className="result-link" href={"/activity?type=chats&agent=" + encodeURIComponent(agent.id)}>View chats with {agent.name}</Link>,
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
    const canSchedule = (agent.workspaceSchedules || inspection.scheduleDestination) && !inspection.readOnly && !inspection.scheduled;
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
            {canSchedule && <ScheduleChat workspace={agent.workspaceSchedules?.audience} destination={inspection.scheduleDestination} send={sendMessage} busy={busy} />}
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
        composer={inspection.scheduled ? (
          <div className={styles.readOnly}>Scheduled result · Read only <Link href={schedulesHref}>View schedules</Link></div>
        ) : inspection.readOnly ? (
          <ReadOnlyChat inspection={inspection} agent={agent} team={team} />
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
              {canSchedule && <Link className="result-link" href={schedulesHref}>View schedules</Link>}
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
            const href = agent.resources?.some(r => r.id === recordLink.resource && !r.folder)
              ? teamLink(team ?? "", "tables", { agent: agent.id, view: recordLink.resource, record: recordLink.record })
              : undefined;
            return href ? <Link className="result-link" href={href} data-turn={turnId} key={i}>{recordLink.label}</Link> : null;
          }
          if (tool) {
            const failed = tool.state === "failed" || tool.state === "rejected" || tool.state === "blocked";
            return failed && tool.serviceId && agent.hasProviderTools && !inspection.scheduled
              ? <div key={i}><ToolRow tool={tool} summary={tool.summary && linkedText(tool.summary, workspaceHref)} />
                  <Link prefetch={false} className="result-link"
                    href={(team ? teamLink(team, "members", { agent: agent.id }) : "/agents/" + encodeURIComponent(agent.id)) +
                      "#connections/" + encodeURIComponent(tool.serviceId)}>
                    Check {agent.name}’s dashboard connection
                  </Link>
                </div>
              : <ToolRow key={i} tool={tool} summary={tool.summary && linkedText(tool.summary, workspaceHref)} />;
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
                <p className="chat-user-text">{linkedText(text, workspaceHref)}</p>
              ) : (
                <Markdown text={text} workspaceHref={workspaceHref} />
              )}
            </article>
          );
        })}
        {agent.sharedWorkspace && <ChangedFiles key={id} id={id} team={team ?? ""} agent={agent.id} busy={busy}/>}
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
          <ChatComposer key={draft?.href} draft={draft} acceptRecord={!draft} name={agent.name} status="idle" draftAgent={agent.id} draftKey={"melon:draft:" + agent.id + ":" + draftId}
            starter={suggestion} send={text => sendMessage(text)} />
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
            draftAgent={agent.id} draftKey={"melon:draft:" + agent.id + ":" + draftId}
            name={agent.name}
            starter={id ? undefined : suggestion}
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
