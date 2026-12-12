"use client";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ProjectChanges } from "./project-changes";
import { ProjectFiles } from "./project-files";
import { ChatCall } from "./chat-call";
import { agentCallActivity } from "eve/client";
import { useEveAgent } from "eve/react";

import { ChevronRight, FolderOpen, Layers2, MessageSquare, Plus } from "lucide-react";
import { WorkspaceHeader } from "./workspace-header";
import { ChatComposer } from "./chat-composer";
import { Markdown } from "./markdown";

export function SessionChat({
  sessionId,
  title = "Projects",
  recipient,
  recipients = [],
  sessionBase = "/s",
  baseUrl,
  filesBase,
  changesBase,
  accessHref,
  agentsHref,
  runsHref,
  newSessionHref = "/",
}: {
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
}) {
  const [recent, setRecent] = useState<{ id: string; title: string }[]>([]);
  const historyKey = baseUrl ? "eve-projects:" + newSessionHref : "eve-projects";
  useEffect(() => {
    try {
      setRecent(JSON.parse(localStorage.getItem(historyKey) || "[]"));
    } catch {
      /* Empty browser history. */
    }
  }, [historyKey]);
  type Tab = "conversation" | "files" | "changes";
  const [tab, setTab] = useState<Tab>("conversation");
  const transcript = useRef<HTMLDivElement>(null);
  const following = useRef(!sessionId);
  const opened = useRef(false);
  const draftTitle = useRef("");
  const agent = useEveAgent({
    baseUrl,
    initialSession: sessionId ? { sessionId, streamIndex: 0 } : undefined,
    resume: Boolean(sessionId),
    followAgents: false,
    onSessionChange(session) {
      if (session?.sessionId && !sessionId) {
        const path = sessionBase + "/" + encodeURIComponent(session.sessionId);
        if (window.location.pathname !== path) {
          const id = session.sessionId;
          const list = [
            { id, title: draftTitle.current || id },
            ...recent.filter((item) => item.id !== id),
          ].slice(0, 40);
          setRecent(list);
          try {
            localStorage.setItem(historyKey, JSON.stringify(list));
          } catch {
            /* The URL still restores the session. */
          }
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
  const started = Boolean(sessionId || agent.session?.sessionId || agent.messages.length);
  const id = sessionId || agent.session?.sessionId;
  const firstUser = agent.messages.find(entry => entry.role === "user")?.parts.find(part => part.type === "text");
  const subject = firstUser?.type === "text" ? firstUser.text.replace(/^(Discuss|Execute):\s*/i, "") : "";
  const restoring = agent.status === "resuming" && !opened.current;
  useLayoutEffect(() => {
    const panel = transcript.current;
    if (!panel || tab !== "conversation" || restoring) return;
    if (!opened.current && agent.messages.length) {
      const last = panel.querySelector<HTMLElement>(".from-agent:last-child");
      if (sessionId && last) {
        panel.scrollTop += last.getBoundingClientRect().top - panel.getBoundingClientRect().top - 16;
      }
      opened.current = true;
    }
  }, [tab, restoring, sessionId, agent.messages.length]);

  // A settled transcript needs no scroll handler or automatic scroll writes.
  useEffect(() => {
    const panel = transcript.current;
    const content = panel?.firstElementChild;
    if (!panel || !content || tab !== "conversation" || agent.status !== "busy") return;
    const trackEdge = () => {
      following.current = panel.scrollHeight - panel.clientHeight - panel.scrollTop <= 2;
    };
    const observer = new ResizeObserver(() => {
      if (following.current) panel.scrollTop = panel.scrollHeight;
    });
    panel.addEventListener("scroll", trackEdge, { passive: true });
    observer.observe(content);
    return () => {
      observer.disconnect();
      panel.removeEventListener("scroll", trackEdge);
    };
  }, [agent.status, tab, started]);

  useEffect(() => {
    function readTab() {
      const hash = window.location.hash;
      setTab(hash === "#changes" && changesBase && id ? "changes" : hash === "#files" && filesBase && id ? "files" : "conversation");
    }
    readTab();
    window.addEventListener("hashchange", readTab);
    return () => window.removeEventListener("hashchange", readTab);
  }, [filesBase, changesBase, id]);

  function selectTab(next: Tab) {
    if (next === tab) return;
    history.pushState(history.state, "", window.location.pathname + window.location.search + (next === "conversation" ? "" : "#" + next));
    setTab(next);
  }

  const composer = <ChatComposer name={recipient.name} status={agent.status} error={agent.error?.message} send={async text => {
    draftTitle.current = text.slice(0, 70);
    selectTab("conversation");
    following.current = true;
    await agent.send(text);
  }}/>;

  return <main className="chat-shell">
    <WorkspaceHeader title={title} active="chat" agentsHref={agentsHref} runsHref={runsHref} chatHref={newSessionHref}/>
    {!started ? <div className="chat-start">
      <span className="chat-emblem"><Layers2 size={27}/></span>
      <h1>{recipient.name}</h1>
      {recipient.description && <p className="chat-intro">{recipient.description}</p>}
      {accessHref && <a className="back" href={accessHref}>View access</a>}
      {recipients.length > 1 && <label className="chat-recipient">Talk to
        <select value={newSessionHref} onChange={event => window.location.assign(event.target.value)}>
          {recipients.map(item => <option key={item.href} value={item.href}>{item.name}</option>)}
        </select>
      </label>}
      {composer}
      {recent.length > 0 && <section className="chat-recents"><h2>Recent conversations</h2>
        {recent.map(project => <a key={project.id} href={sessionBase + "/" + encodeURIComponent(project.id)}>
          <MessageSquare size={15}/><span>{project.title}</span><ChevronRight size={14}/></a>)}
      </section>}
    </div> : <>
      <div className="chat-toolbar"><div className="chat-session-title">
        <span className="chat-avatar"><Layers2 size={17}/></span><div className="chat-identity"><h1>{recipient.name}</h1>{subject && <small title={subject}>{subject}</small>}</div></div>
        {accessHref && <a href={accessHref}>View access</a>}
        <a href={newSessionHref}><Plus size={16}/>New chat</a>
      </div>
      <nav className="chat-tabs" aria-label="Session views">
        <button aria-pressed={tab === "conversation"} onClick={() => selectTab("conversation")}><MessageSquare size={15}/>Conversation</button>
        {changesBase && id && <button aria-pressed={tab === "changes"} onClick={() => selectTab("changes")}>Changes</button>}
        {filesBase && id && <button aria-pressed={tab === "files"} onClick={() => selectTab("files")}><FolderOpen size={15}/>Project files</button>}
      </nav>
      <div className="chat-scroll" hidden={tab !== "conversation"} ref={transcript} tabIndex={0} aria-label="Scroll conversation">
        <div className="chat-column">{
          restoring ? <p role="status">Opening conversation…</p> :
          <section aria-label="Conversation messages">{agent.messages.filter(entry => entry.parts.some(part => part.type === "text" || (part.type === "tool" && !part.hidden && part.name !== "eve__task_wait"))).map(entry => <article key={entry.id} className={"chat-message " + (entry.role === "user" ? "from-user" : "from-agent")}>
            <div className="chat-author">{entry.role === "user" ? "You" : <><Layers2 size={14}/>{recipient.name}</>}</div>
            {entry.parts.map((part, i) => part.type === "text" ?
              entry.role === "user" ? <p className="chat-user-text" key={i}>{part.text}</p> : <Markdown key={i} text={part.text}/> :
              part.type === "tool" && !part.hidden && part.name !== "eve__task_wait" ? (() => {
                const activity = agentCallActivity(agent, part.callId);
                const children = activity.status === "linked" ? activity.sessions : [];
                return <ChatCall view={agent.view} key={part.callId} part={part} childrenSent={children}
                  names={children.map(child => agent.agents[child.sessionId]?.name || "").filter(Boolean)}
                  baseUrl={baseUrl} runsHref={runsHref}/>;
              })() : null)}
          </article>)}
          </section>}</div>
      </div>
      {filesBase && id && <div className="chat-scroll" hidden={tab !== "files"} tabIndex={0} aria-label="Scroll files"><div className="chat-column">
        <ProjectFiles key={id} url={filesBase + "/" + encodeURIComponent(id)} visible={tab === "files"} settled={agent.status === "idle"}/>
      </div></div>}
      {changesBase && id && tab === "changes" && <div className="chat-scroll"><div className="chat-column">
        <ProjectChanges url={changesBase + "/" + encodeURIComponent(id)} settled={agent.status === "idle"}/>
      </div></div>}
      <div className="chat-dock">{composer}</div>
    </>}
  </main>;
}
