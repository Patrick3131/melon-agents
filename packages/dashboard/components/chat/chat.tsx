"use client";
import Link from "next/link";
import { AgentMark } from "../../compact/agent-mark";
import { teamHref, teamLink } from "../../lib/teams";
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
  Activity,
  Bot,
  CalendarClock,
  ChevronLeft,
  FileDiff,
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
  recipient: { name: string; description?: string; groups?: string[]; dashboardChat?: boolean; channelOnly?: { channel: string } };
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
      activity={<SessionActivity view={agent.view} agents={agent.agents} />}
      composer={
        <ChatComposer
          name={recipient.name}
          status={agent.status}
          error={
            failure ||
            (agent.error && "Chat unavailable. Reopen to retry.")
          }
          queue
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
  title = "Melon Agents",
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
  workspace,
  recentWork,
  schedules,
  agentOverview,
  changes,
  activity,
  activityLabel,
  turnControl,
  agentId,
  team,
  recipientPicker,
  scheduling,
  offset,
  rememberOffset,
}: Options & {
  team?: string;
  recipientPicker?: ReactNode;
  scheduling?: boolean;
  offset?: number | null;
  rememberOffset?: (value: number | null) => void;
  status: string;
  subject: string;
  composer: ReactNode;
  children: ReactNode;
  files?: ReactNode;
  workspace?: (fragment: string) => ReactNode;
  recentWork?: ReactNode;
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
  const [fragment, navigate] = useState("");
  const [view, detail] = fragment.slice(1).split("/");
  const hasActivity = !!(activity || changes || schedules);
  const tab = (view === "workspace" && (workspace || files)) || (view === "activity" && hasActivity) ||
    (view === "agent" && agentOverview) ? view : "conversation";
  const currentWorkspace = useRef("#workspace");
  // An explicit turn takes precedence over a previously scrolled team chat.
  const [jump, setJump] = useState(() => offset != null && typeof window !== "undefined" && !location.hash.startsWith("#turn-"));
  const restore = useRef(offset);
  const [openedFiles, showFiles] = useState(false);
  const transcript = useRef<HTMLDivElement>(null);
  const id = sessionId;
  const started = !!id;
  useEffect(() => {
    if (tab === "workspace") { currentWorkspace.current = fragment; showFiles(true); }
  }, [tab, fragment]);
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
    function readTab() { navigate(location.hash); }
    readTab();
    window.addEventListener("hashchange", readTab);
    return () => window.removeEventListener("hashchange", readTab);
  }, []);
  function selectTab(next: string) {
    // Native fragments let the browser, sidebar and nested inspectors observe the same transition.
    const dest = next === "workspace" && tab !== next ? currentWorkspace.current : "#" + next;
    if (location.hash !== dest) location.hash = dest;
  }
  useLayoutEffect(() => {
    const panel = transcript.current;
    if (!panel || tab !== "conversation" || !id) return;
    const content = panel.firstElementChild!;
    const target = Array.from(
      panel.querySelectorAll<HTMLElement>("[data-turn]"),
    ).find((el) => "#turn-" + encodeURIComponent(el.dataset.turn!) === location.hash);
    target?.setAttribute("aria-current", "location");
    if (target && !jump) target.scrollIntoView({ block: "start" });
    else if (jump && restore.current != null) panel.scrollTop = restore.current;
    else if (!jump && status !== "resuming" && tab === "conversation")
      panel.scrollTop = panel.scrollHeight;
    restore.current = null;
    const observer = new ResizeObserver(() => {
      if (!jump && !target) panel.scrollTop = panel.scrollHeight;
    });
    observer.observe(content);
    return () => {
      target?.removeAttribute("aria-current");
      observer.disconnect();
    };
  }, [id, tab, status, jump, fragment]);
  const Shell = agentId ? "div" : "main";
  const member = agentId ? <Link href={team ? teamLink(team, "members", { agent: agentId }) :
    "/agents/" + encodeURIComponent(agentId)}>{recipient.name}</Link> : recipient.name;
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
              <AgentMark name={recipient.name} />
              {recipientPicker || <div className="chat-identity">
                <h1>{subject || member}</h1>
                {(subject || (!team && agentId && recipient.groups?.length)) ? <small>
                  {!team && agentId && recipient.groups?.map((group, i) => <span key={group}>{i > 0 && " · "}<Link href={teamHref(group)}>{group}</Link></span>)}
                  {!team && subject && !!recipient.groups?.length && " · "}
                  {subject && member}
                </small> : null}
              </div>}
            </div>
            {turnControl}
            {agentId && tab !== "conversation" && <button className="button secondary" onClick={() => selectTab("conversation")}>Back to chat</button>}
            {agentId && tab === "conversation" && workspace && <button className="button secondary" onClick={() => selectTab("workspace")}>Chat files</button>}
            {agentId && tab === "conversation" && hasActivity && <button className="button secondary chat-run-details" onClick={() => selectTab("activity")}>Run details</button>}
            {accessHref && <a href={accessHref}>View access</a>}
            {started && !agentId && <a href={newSessionHref}>
              {recipient.channelOnly
                ? <><MessageSquare size={16} /> All chats</>
                : <><Plus size={16} /> New chat</>}
            </a>}
          </div>
          {!agentId && <nav className="chat-tabs" aria-label="Session views">
            <button
              aria-pressed={tab === "conversation"}
              onClick={() => selectTab("conversation")}
            >
              <MessageSquare size={15} aria-hidden />
              Chat
            </button>

            {(files || workspace) && (
              <button aria-pressed={tab === "workspace"} onClick={() => selectTab("workspace")}>
                <FolderOpen size={15} aria-hidden /> Workspace
              </button>
            )}
            {hasActivity && (
              <button aria-pressed={tab === "activity"} onClick={() => selectTab("activity")}>
                <Activity size={15} aria-hidden /> Activity {activityLabel}
              </button>
            )}
            {agentOverview && (
              <button aria-pressed={tab === "agent"} onClick={() => selectTab("agent")}>
                <Bot size={15} aria-hidden /> Agent
              </button>
            )}
          </nav>}
          <div className="chat-content" data-view={tab === "workspace" && files ? "files" : tab}>
            {!started ? (
              <div className="chat-thread">
                <div className="chat-start">
                  <div className="chat-welcome">
                    <span className="melon-mark" aria-hidden="true" />
                    <h2>{scheduling ? "What should I schedule?" : recipient.channelOnly && !recipient.dashboardChat ? "Review conversations" : "How can I help?"}</h2>
                    <p className="chat-intro">{scheduling ? "Describe the task, when it should run, your time zone and where you want the results." : recipient.description}</p>
                  </div>
                  {composer}
                  {tab === "conversation" && recentWork}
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
                  const aboveLatest = panel.scrollHeight - panel.clientHeight - panel.scrollTop > 40;
                  rememberOffset?.(aboveLatest ? panel.scrollTop : null);
                  setJump(aboveLatest);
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
                      history.replaceState(history.state, "", location.pathname + location.search);
                      setJump(false);
                    }}>
                    <ArrowDown size={16} aria-hidden />
                  </button>
                )}
                {composer}
              </div>
            </div>}
            {(workspace || files) && openedFiles && (
              <div className="chat-scroll chat-files" hidden={tab !== "workspace"}>
                {workspace?.(tab === "workspace" ? fragment : currentWorkspace.current) ?? files}
              </div>
            )}
            {tab === "agent" && (
              <div className="chat-scroll chat-agent-detail">{agentOverview}</div>
            )}
            {tab === "activity" && (
              <div className="chat-scroll" key={detail}>
                {detail === "schedules" && schedules ? <>
                  <a className="chat-activity-back" href="#activity"><ChevronLeft size={16}/> Activity</a>
                  {schedules}
                </> : detail === "changes" && changes ? <>
                  <a className="chat-activity-back" href="#activity"><ChevronLeft size={16}/> Activity</a>
                  <div className="chat-column">{changes}</div>
                </> : <div className="chat-column">
                  {(schedules || changes) && <div className="chat-activity-links">
                    {schedules && <a href="#activity/schedules"><CalendarClock size={16}/> Schedules</a>}
                    {changes && <a href="#activity/changes"><FileDiff size={16}/> Changes</a>}
                  </div>}
                  {activity}
                </div>}
              </div>
            )}
          </div>
        </>
      )}
    </Shell>
  );
}
