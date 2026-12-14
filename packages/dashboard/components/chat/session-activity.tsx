import { sessionActivityMetrics, sessionStatus, visibleTool } from "@melon/agent-contract/eve-events";
import {
  calls,
  deliveries,
  reply,
  turns,
  type SessionView,
} from "eve/events";
import type { ConversationState } from "eve/client";
import {
  redact,
  inspectFailure,
  type AgentInspection,
  type Json,
} from "@melon/agent-contract";
import { ActivityInspector } from "./activity-inspector";

function visible(value: unknown) {
  if (value === undefined) return;
  const safe = redact(value as Json);
  return typeof safe === "string" ? safe : JSON.stringify(safe, null, 2);
}

// Studio already observes authorized sessions with useEveAgent. Reuse those
// views when the tab opens, without opening a second stream for every agent.
export function SessionActivity({
  view,
  agents,
  rootName,
}: {
  view: SessionView;
  agents: ConversationState["agents"];
  rootName: string;
}) {
  const rows: AgentInspection[] = [];
  function visit(
    name: string,
    view: SessionView,
    agents: ConversationState["agents"],
  ) {
    const history = turns(view);
    rows.push({
      name,
      ...sessionStatus(view),
      metrics: sessionActivityMetrics(view),
      assignments: rows.length
        ? history.map(({ turnId }) => ({
            question: deliveries(view, { turnId })
              .flatMap(
                (d) =>
                  d.parts?.flatMap((p) =>
                    p.kind === "text" ? [p.text] : [],
                  ) ?? [],
              )
              .join("\n"),
            answer: reply(view, turnId)
              .flatMap((p) =>
                p.kind === "text" || p.kind === "result"
                  ? [visible(p.value)]
                  : [],
              )
              .join("\n"),
          }))
        : [],
      tools: calls(view)
        .filter(visibleTool)
        .map((c) => ({
          name: c.name,
          status: c.state,
          failure: c.state === "failed" ? inspectFailure(c.error) : undefined,
          start: c.startedAt,
          end: c.endedAt,
          request: visible(c.input),
          result: visible(c.output),
        })),
    });
    for (const child of Object.values(agents)) {
      const o = child.observation;
      if (o.status === "not-followed" || o.status === "unavailable") {
        rows.push({
          name: child.name,
          status: "unavailable",
          tools: [],
          assignments: [],
        });
      } else {
        visit(child.name, o.conversation.view, o.conversation.agents);
      }
    }
  }
  visit(rootName, view, agents);
  return <ActivityInspector report={{ agents: rows }} />;
}
