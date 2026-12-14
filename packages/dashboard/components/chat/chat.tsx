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
import { ChatCall } from "./chat-call";
import { agentCallActivity } from "eve/client";
import { useEveAgent } from "eve/react";

import {
  ChevronRight,
  FolderOpen,
  Layers2,
  MessageSquare,
  Plus,
} from "lucide-react";
import { WorkspaceHeader } from "../workspace-header";
import { ChatComposer } from "./chat-composer";
import { Markdown } from "../markdown";

import { activeTurn, openInteractions } from "eve/events";
import { SessionActivity, sessionActivity } from "./session-activity";
import { api } from "../../lib/api";
import { groupRuns, type RunSummary } from "../../lib/history";

type Options = {
  sessionId?: string;
  title?: string;
  recipient: { name: string; description?: string };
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
      activity={
        <SessionActivity
          {...sessionActivity(agent.view, agent.agents, recipient.name)}
        />
      }
      composer={
        <ChatComposer
          name={recipient.name}
          status={agent.status}
          error={
            failure ||
            (agent.error && "Conversation unavailable. Reopen to retry.")
          }
          queue
          steering
          stop={activeTurn(agent.view) ? () => agent.cancel() : undefined}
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
                (part.type === "tool" &&
                  !part.hidden &&
                  part.name !== "eve__task_wait"),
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
              ) : part.type === "tool" &&
                !part.hidden &&
                part.name !== "eve__task_wait" ? (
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
  changes,
  activity,
  agentId,
}: Options & {
  status: string;
  subject: string;
  composer: ReactNode;
  children: ReactNode;
  files?: ReactNode;
  changes?: ReactNode;
  activity?: ReactNode;
  agentId?: string;
}) {
  const [recent, setRecent] = useState<RunSummary[]>([]);
  const [historyFailed, setHistoryFailed] = useState(false);
  const [historyAttempt, retryHistory] = useState(0);
  const [query, search] = useState("");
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
    if (started || baseUrl) return;
    const controller = new AbortController();
    setHistoryFailed(false);
    setRecent([]);
    api<RunSummary[]>(
      agentId ? "conversations?agent=" + encodeURIComponent(agentId) : "runs",
      { signal: controller.signal },
    )
      .then((rows) =>
        setRecent(
          groupRuns(
            rows.filter((r) =>
              agentId ? r.agentId === agentId : !!r.conversationId,
            ),
          ).map((group) => group[0]),
        ),
      )
      .catch(() => {
        if (!controller.signal.aborted) setHistoryFailed(true);
      });
    return () => controller.abort();
  }, [started, baseUrl, agentId, historyAttempt]);
  useEffect(() => {
    function readTab() {
      const hash = location.hash.slice(1);
      setTab(
        (hash === "files" && files) ||
          (hash === "activity" && activity) ||
          (hash === "changes" && changes)
          ? hash
          : "conversation",
      );
    }
    readTab();
    window.addEventListener("hashchange", readTab);
    return () => window.removeEventListener("hashchange", readTab);
  }, [id, !!files, !!activity, !!changes]);
  function selectTab(next: string) {
    history.pushState(
      history.state,
      "",
      location.pathname +
        location.search +
        (next === "conversation" ? "" : "#" + next),
    );
    setTab(next);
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
  return (
    <main className="chat-shell">
      <WorkspaceHeader
        title={title}
        active="chat"
        agentsHref={agentsHref}
        runsHref={runsHref}
        chatHref={newSessionHref}
      />
      {!started ? (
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
              Couldn’t load conversations.{" "}
              <button className="result-link" onClick={() => retryHistory(n => n + 1)}>Retry</button>
            </p>
          )}
          {recent.length > 0 && (
            <section className="chat-recents">
              <h2>Conversations</h2>
              <input
                aria-label="Search conversations"
                placeholder="Search conversations"
                value={query}
                onChange={(event) => search(event.target.value)}
              />
              {recent
                .filter((r) =>
                  r.subject?.toLowerCase().includes(query.toLowerCase()),
                )
                .map((project) => (
                  <a
                    key={project.id}
                    href={
                      sessionBase +
                      "/" +
                      encodeURIComponent(project.conversationId ?? project.id)
                    }
                  >
                    <MessageSquare size={15} />
                    <span>{project.subject || project.agentName}</span>
                    <small>
                      {!project.conversationId && "Archived · "}
                      {project.status} ·{" "}
                      {new Date(project.createdAt).toLocaleDateString()}
                    </small>
                    <ChevronRight size={14} />
                  </a>
                ))}
            </section>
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
            {accessHref && <a href={accessHref}>View access</a>}
            <a href={newSessionHref}>
              <Plus size={16} />
              New chat
            </a>
          </div>
          <nav className="chat-tabs" aria-label="Session views">
            <button
              aria-pressed={tab === "conversation"}
              onClick={() => selectTab("conversation")}
            >
              <MessageSquare size={15} />
              Conversation
            </button>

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
                Files
              </button>
            )}
            {activity && (
              <button
                aria-pressed={tab === "activity"}
                onClick={() => selectTab("activity")}
              >
                Activity
              </button>
            )}
          </nav>
          <div className="chat-content" data-view={tab}>
            <div className="chat-thread">
              <div
                className="chat-scroll"
                ref={transcript}
                tabIndex={0}
                aria-label="Scroll conversation"
                onScroll={(e) => {
                  const panel = e.currentTarget;
                  setJump(
                    panel.scrollHeight - panel.clientHeight - panel.scrollTop >
                      40,
                  );
                }}
              >
                <div className="chat-column">
                  <section aria-label="Conversation messages">
                    {children}
                  </section>
                </div>
              </div>
              {jump && tab === "conversation" && (
                <button
                  className="chat-jump"
                  onClick={() => {
                    history.replaceState(history.state, "", location.pathname);
                    setJump(false);
                  }}
                >
                  Jump to latest ↓
                </button>
              )}
              <div className="chat-dock">{composer}</div>
            </div>
            {files && openedFiles && (
              <div className="chat-scroll chat-files" hidden={tab !== "files"}>
                {files}
              </div>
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
    </main>
  );
}
