import { calls, runs, type SessionView } from "eve/events";
import { useEveAgent } from "eve/react";

type AgentTree = ReturnType<typeof useEveAgent>["agents"];
interface ActivityRow {
  id: string;
  actor: string;
  title: string;
  status: string;
  time?: string;
}

export function sessionActivity(view: SessionView, agents: AgentTree, rootName: string) {
  const rows: ActivityRow[] = [];
  const notices: string[] = [];
  function visit(actor: string, key: string, view: SessionView, children: AgentTree) {
    for (const run of runs(view)) {
      rows.push({ id: key + "/model/" + run.runId, actor, title: run.modelId || "Model request",
        status: run.outcome || run.status, time: run.startedAt });
    }
    for (const call of calls(view)) {
      if (!call.hidden) rows.push({ id: key + "/call/" + call.callId, actor, title: call.label || call.name,
        status: call.state, time: call.startedAt });
    }
    for (const child of Object.values(children)) {
      const observation = child.observation;
      if (["unavailable", "interrupted", "not-followed"].includes(observation.status)) {
        notices.push(child.name + " activity: " + (observation.reason || observation.status));
      }
      if (observation.status !== "not-followed") {
        visit(child.name, key + "/" + child.sessionId, observation.conversation.view, observation.conversation.agents);
      }
    }
  }
  visit(rootName, "root", view, agents);
  rows.sort((a,b) => (b.time || "").localeCompare(a.time || ""));
  return { rows, notices };
}

export function SessionActivity({ rows, notices }: ReturnType<typeof sessionActivity>) {
  return <section aria-label="Run activity">
    {!rows.length && <p>Waiting for the first run event…</p>}
    {notices.map((notice,i) => <p key={i} role="status">{notice}</p>)}
    <ol className="run-events">{rows.map(row => <li key={row.id}>
      <i className="chat-event-dot" data-status={row.status} aria-hidden="true"/>
      <div className="chat-event-detail"><strong>{row.actor}</strong>{row.title}<small>{row.status}</small></div>
      {row.time && <time dateTime={row.time}>{new Date(row.time).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</time>}
    </li>)}</ol>
  </section>;
}


// Descendant streams are only needed while the activity inspector is open.
export function SessionActivityStream({ sessionId, baseUrl, rootName }: {
  sessionId: string; baseUrl?: string; rootName: string;
}) {
  const agent = useEveAgent({
    baseUrl, initialSession: { sessionId, streamIndex: 0 }, resume: true, followAgents: true,
  });
  if (agent.error) return <p role="alert">{agent.error.message}</p>;
  if (agent.status === "resuming") return <p role="status">Opening activity…</p>;
  return <SessionActivity {...sessionActivity(agent.view, agent.agents, rootName)}/>;
}
