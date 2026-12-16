"use client";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { ProjectChanges } from "./project-changes";
import { ProjectFiles } from "./project-files";
import { ConversationList } from "./conversation-list";
import { ChatCall } from "./chat-call";
import { agentCallActivity } from "eve/client";
import { useEveAgent } from "eve/react";

import {
  ArrowDown,
  FolderOpen,
  Layers2,
  MessageSquare,
  Plus,
} from "lucide-react";
import { WorkspaceHeader } from "../workspace-header";
import { ChatComposer } from "./chat-composer";
import { Markdown } from "../markdown";

import { activeTurn, openInteractions } from "eve/events";
import { sessionActivityMetrics, visibleTool } from "@melon/agent-contract/eve-events";
import { SessionActivity } from "./session-activity";
import { UsageHint } from "./activity-inspector";
import { api } from "../../lib/api";
import { groupRuns, type RunSummary } from "../../lib/history";

type Options = {
  sessionId?: string;
  title?: string;
  recipient: { name: string; description?: string; dashboardChat?: boolean; channelOnly?: { channel: string } };
  recipients?: { name: string; href: string }[];
  sessionBase?: string;
  baseUrl?: string;
  filesBase?: string;
  changesBase?: string;
  accessHref?: string;
  agentsHref?: string;
  runsHref?: string;
  newSessionHref?: string;
};

export function SessionChat(props: Options) {
  // Eve reads the session and transport when the hook creates its store.
  return <EveChat key={JSON.stringify([props.baseUrl, props.sessionId])} {...props} />;
}

function EveChat(props: Options) {
  const {
    sessionId,
    sessionBase = "/s",
    baseUrl,
    recipient,
    runsHref,
    filesBase,
    changesBase,
  } = props;
  const [failure, fail] = useState("");
  const agent = useEveAgent({
    baseUrl,
    initialSession: sessionId ? { sessionId, streamIndex: 0 } : undefined,
    resume: Boolean(sessionId),
    followAgents: (child) => child.depth <= 2,
    onSessionChange(session) {
      if (session?.sessionId && !sessionId) {
        const path = sessionBase + "/" + encodeURIComponent(session.sessionId);
        if (window.location.pathname !== path) {
          History.prototype.replaceState.call(
            window.history,
            window.history.state,
            "",
            path,
          );
        }
      }
    },
  });

  const id = sessionId || agent.session?.sessionId;
  const firstUser = agent.messages
    .find((entry) => entry.role === "user")
    ?.parts.find((part) => part.type === "text");
  const subject =
    firstUser?.type === "text"
      ? firstUser.text.replace(/^(Discuss|Execute):\s*/i, "")
      : "";
  const active = activeTurn(agent.view);
  const pending = openInteractions(agent.view);
  return (
    <ChatSurface
      {...props}
      sessionId={id}
      subject={subject}
      status={agent.status}
      files={
        filesBase &&
        id && (
          <ProjectFiles
            key={id}
            url={filesBase + "/" + encodeURIComponent(id)}
            visible
            settled={agent.status === "idle"}
          />
        )
      }
      changes={
        changesBase &&
        id && (
          <ProjectChanges
            url={changesBase + "/" + encodeURIComponent(id)}
            settled={agent.status === "idle"}
          />
        )
      }
      activityLabel={<UsageHint metrics={sessionActivityMetrics(agent.view)} />}
      activity={<SessionActivity view={agent.view} agents={agent.agents} rootName={recipient.name} />}
      composer={
        <ChatComposer
          name={recipient.name}
          status={agent.status}
          error={
            failure ||
            (agent.error && "Chat unavailable. Reopen to retry.")
          }
          queue
          steering={!!active}
          stop={active ? agent.cancel : undefined}
          send={async (text, steer) => {
            await agent.send(text, { turnPolicy: steer ? "steer" : "queue" });
          }}
        />
      }
    >
      {agent.messages
        .filter(
          (entry) =>
            entry.metadata?.result !== undefined ||
            entry.parts.some(
              (part) =>
                part.type === "text" ||
                (part.type === "tool" && visibleTool(part)),
            ),
        )
        .map((entry) => (
          <article
            data-turn={entry.metadata?.turnId}
            key={entry.id}
            className={
              "chat-message " +
              (entry.role === "user" ? "from-user" : "from-agent")
            }
          >
            <div className="chat-author">
              {entry.role === "user" ? (
                "You"
              ) : (
                <>
                  <Layers2 size={14} />
                  {recipient.name}
                </>
              )}
            </div>
            {entry.parts.map((part, i) =>
              part.type === "text" ? (
                entry.role === "user" ? (
                  <p className="chat-user-text" key={i}>
                    {part.text}
                  </p>
                ) : (
                  <Markdown key={i} text={part.text} />
                )
              ) : part.type === "tool" && visibleTool(part) ? (
                (() => {
                  const activity = agentCallActivity(agent, part.callId);
                  const children =
                    activity.status === "linked" ? activity.sessions : [];
                  return (
                    <ChatCall
                      view={agent.view}
                      key={part.callId}
                      part={part}
                      childrenSent={children}
                      names={children
                        .map(
                          (child) => agent.agents[child.sessionId]?.name || "",
                        )
                        .filter(Boolean)}
                      agents={agent.agents}
                      runsHref={runsHref}
                    />
                  );
                })()
              ) : null,
            )}
            {entry.metadata?.result !== undefined && (
              <pre className="chat-result">
                {JSON.stringify(entry.metadata.result, null, 2)}
              </pre>
            )}
          </article>
        ))}
      {pending.map(({ interactionId, request }) => (
        <form
          key={interactionId}
          className="chat-composer"
          onSubmit={async (event) => {
            event.preventDefault();
            const optionId =
              (event.nativeEvent as SubmitEvent).submitter?.getAttribute(
                "value",
              ) || undefined;
            const text =
              String(
                new FormData(event.currentTarget).get("answer") || "",
              ).trim() || undefined;
            if (!optionId && !text) return;
            fail("");
            try {
              await agent.respond([{ interactionId, optionId, text }]);
            } catch {
              fail("Could not submit the response. Check the pending request.");
            }
          }}
        >
          <p>{request.prompt}</p>
          {request.options?.map((option) => (
            <button className="chat-send" key={option.id} value={option.id}>
              {option.label}
            </button>
          ))}
          {(request.allowFreeform ||
            (!request.options?.length && request.kind === "question")) && (
            <>
              <textarea name="answer" aria-label="Your answer" />
              <button className="chat-send">Respond</button>
            </>
          )}
        </form>
      ))}
    </ChatSurface>
  );
}

export function ChatSurface({
  sessionId,
  title = "Projects",
  recipient,
  recipients = [],
  sessionBase = "/s",
  baseUrl,
  accessHref,
  agentsHref,
  runsHref,
  newSessionHref = "/",
  status,
  subject,
  composer,
  children,
  files,
  filesLabel = "Files",
  results,
  schedules,
  agentOverview,
  changes,
  activity,
  activityLabel,
  turnControl,
  agentId,
}: Options & {
  status: string;
  subject: string;
  composer: ReactNode;
  children: ReactNode;
  files?: ReactNode;
  filesLabel?: string;
  results?: ReactNode;
  schedules?: ReactNode;
  agentOverview?: ReactNode;
  changes?: ReactNode;
  activity?: ReactNode;
  activityLabel?: ReactNode;
  turnControl?: ReactNode;
  agentId?: string;
}) {
  const [recent, setRecent] = useState<RunSummary[]>([]);
  const [historyFailed, setHistoryFailed] = useState(false);
  const [historyAttempt, retryHistory] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [tab, setTab] = useState("conversation");
  const [jump, setJump] = useState(false);
  const [openedFiles, showFiles] = useState(false);
  const transcript = useRef<HTMLDivElement>(null);
  const id = sessionId;
  const started = !!id;
  useEffect(() => {
    if (tab === "files") showFiles(true);
  }, [tab]);
  useEffect(() => {
    if (started || baseUrl || agentId) return;
    const controller = new AbortController();
    setHistoryFailed(false);
    setRefreshing(true);

    api<RunSummary[]>(
      "runs",
      { signal: controller.signal },
    )
      .then((rows) => {
        if (controller.signal.aborted) return;
        setRecent(
          groupRuns(
            rows.filter((r) => !!r.conversationId),
          ).map((group) => group[0]),
        );
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setRecent([]);
          setHistoryFailed(true);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setRefreshing(false);
      });
    return () => controller.abort();
  }, [started, baseUrl, agentId, historyAttempt]);
  useLayoutEffect(() => {
    function readTab() {
      const hash = location.hash.slice(1).split("/")[0];
      setTab(
        (hash === "files" && files) ||
          (hash === "results" && results) ||
          (hash === "schedules" && schedules) ||
          (hash === "agent" && agentOverview) ||
          (hash === "activity" && activity) ||
          (hash === "changes" && changes)
          ? hash
          : "conversation",
      );
    }
    readTab();
    window.addEventListener("hashchange", readTab);
    return () => window.removeEventListener("hashchange", readTab);
  }, [id, !!files, !!activity, !!changes, !!results, !!schedules, !!agentOverview]);
  function selectTab(next: string) {
    history.pushState(
      history.state,
      "",
      location.pathname +
        location.search +
        (next === "conversation" ? "" : "#" + next),
    );
    setTab(next);
    if (agentId) sessionStorage.setItem("melon:view:" + agentId, location.pathname + location.hash);
  }
  useLayoutEffect(() => {
    const panel = transcript.current;
    if (!panel || tab !== "conversation" || !id) return;
    const content = panel.firstElementChild!;
    const target = Array.from(
      panel.querySelectorAll<HTMLElement>("[data-turn]"),
    ).find((el) => "#turn-" + el.dataset.turn === location.hash);
    if (target && !jump) target.scrollIntoView({ block: "start" });
    else if (!jump && status !== "resuming" && tab === "conversation")
      panel.scrollTop = panel.scrollHeight;
    const observer = new ResizeObserver(() => {
      if (!jump && !target) panel.scrollTop = panel.scrollHeight;
    });
    observer.observe(content);
    return () => observer.disconnect();
  }, [id, tab, status, jump]);
  const Shell = agentId ? "div" : "main";
  return (
    <Shell className={agentId ? "chat-pane" : "chat-shell"}>
      {!agentId && <WorkspaceHeader
        title={title}
        active="chat"
        agentsHref={agentsHref}
        runsHref={runsHref}
        chatHref={newSessionHref}
      />}
      {!started && !agentId ? (
        <div className="chat-start">
          <span className="chat-emblem">
            <Layers2 size={27} />
          </span>
          <h1>{recipient.name}</h1>
          {recipient.description && (
            <p className="chat-intro">{recipient.description}</p>
          )}
          {accessHref && (
            <a className="back" href={accessHref}>
              View access
            </a>
          )}
          {recipients.length > 1 && (
            <label className="chat-recipient">
              Talk to
              <select
                value={newSessionHref}
                onChange={(event) => window.location.assign(event.target.value)}
              >
                {recipients.map((item) => (
                  <option key={item.href} value={item.href}>
                    {item.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {composer}
          {historyFailed && (
            <p className="chat-recents" role="alert">
              Couldn’t load chats.{" "}
              <button className="result-link" onClick={() => retryHistory(n => n + 1)}>Retry</button>
            </p>
          )}
          {recipient.channelOnly && !recent.length && !historyFailed && (
            <p className="chat-recents" role="status">
              {refreshing ? "Loading chats…" : "No visible chats yet."}
            </p>
          )}
          {recent.length > 0 && (
            <ConversationList
              rows={recent}
              sessionBase={sessionBase}
              refreshing={refreshing}
            />
          )}
        </div>
      ) : (
        <>
          <div className="chat-toolbar">
            <div className="chat-session-title">
              <span className="chat-avatar">
                <Layers2 size={17} />
              </span>
              <div className="chat-identity">
                <h1>{subject || recipient.name}</h1>
                {subject && <small>{recipient.name}</small>}
              </div>
            </div>
            {turnControl}
            {accessHref && <a href={accessHref}>View access</a>}
            {started && !agentId && <a href={newSessionHref}>
              {recipient.channelOnly
                ? <><MessageSquare size={16} /> All chats</>
                : <><Plus size={16} /> New chat</>}
            </a>}
          </div>
          <nav className="chat-tabs" aria-label="Session views">
            <button
              aria-pressed={tab === "conversation"}
              onClick={() => selectTab("conversation")}
            >
              <MessageSquare size={15} />
              Chat
            </button>

            {results && (
              <button aria-pressed={tab === "results"} onClick={() => selectTab("results")}>
                Results
              </button>
            )}
            {changes && (
              <button
                aria-pressed={tab === "changes"}
                onClick={() => selectTab("changes")}
              >
                Changes
              </button>
            )}
            {files && (
              <button
                aria-pressed={tab === "files"}
                onClick={() => selectTab("files")}
              >
                <FolderOpen size={15} />
                {filesLabel}
              </button>
            )}
            {activity && (
              <button
                aria-pressed={tab === "activity"}
                onClick={() => selectTab("activity")}
              >
                Activity {activityLabel}
              </button>
            )}
            {schedules && (
              <button aria-pressed={tab === "schedules"} onClick={() => selectTab("schedules")}>
                Schedules
              </button>
            )}
            {agentOverview && (
              <button aria-pressed={tab === "agent"} onClick={() => selectTab("agent")}>
                Agent
              </button>
            )}
          </nav>
          <div className="chat-content" data-view={tab}>
            {!started ? (
              <div className="chat-thread">
                <div className="chat-start">
                  <div className="chat-welcome">
                    <span className="melon-mark" aria-hidden="true" />
                    <h2>{recipient.channelOnly && !recipient.dashboardChat ? "Review conversations" : "How can I help?"}</h2>
                    <p className="chat-intro">{recipient.description}</p>
                  </div>
                  {composer}
                </div>
              </div>
            ) : <div className="chat-thread">
              <div
                className="chat-scroll"
                ref={transcript}
                tabIndex={0}
                aria-label="Scroll chat"
                onScroll={(e) => {
                  const panel = e.currentTarget;
                  setJump(
                    panel.scrollHeight - panel.clientHeight - panel.scrollTop >
                      40,
                  );
                }}
              >
                <div className="chat-column">
                  <section aria-label="Chat messages">
                    {children}
                  </section>
                </div>
              </div>
              <div className="chat-dock">
                {jump && tab === "conversation" && (
                  <button className="chat-jump" aria-label="Jump to latest" title="Jump to latest"
                    onClick={() => {
                      history.replaceState(history.state, "", location.pathname);
                      setJump(false);
                    }}>
                    <ArrowDown size={16} aria-hidden />
                  </button>
                )}
                {composer}
              </div>
            </div>}
            {files && openedFiles && (
              <div className="chat-scroll chat-files" hidden={tab !== "files"}>
                {files}
              </div>
            )}
            {tab === "schedules" && <div className="chat-scroll">{schedules}</div>}
            {tab === "results" && <div className="chat-scroll">{results}</div>}
            {tab === "agent" && (
              <div className="chat-scroll chat-agent-detail">{agentOverview}</div>
            )}
            {tab === "changes" && (
              <div className="chat-scroll">
                <div className="chat-column">{changes}</div>
              </div>
            )}
            {tab === "activity" && (
              <div className="chat-scroll">
                <div className="chat-column">{activity}</div>
              </div>
            )}
          </div>
        </>
      )}
    </Shell>
  );
}
