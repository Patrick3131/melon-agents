import { activityPayload, coordinatorLabel, delegatedTurns, sessionActivityMetrics, sessionStatus, visibleTool } from "@melon/agent-contract/eve-events";
import {
  calls,
  type SessionView,
} from "eve/events";
import type { ConversationState } from "eve/client";
import {
  inspectionText, referenceNotice, operatorPreview,
  inspectFailure,
  type AgentInspection,
} from "@melon/agent-contract";
import { ActivityInspector } from "./activity-inspector";

// Reuse authorized useEveAgent views when the tab opens to avoid a second stream per agent.
export function SessionActivity({
  view,
  agents,
}: {
  view: SessionView;
  agents: ConversationState["agents"];
}) {
  const rows: AgentInspection[] = [];
  function visit(
    name: string,
    view: SessionView,
    agents: ConversationState["agents"],
    parent?: { name: string; view: SessionView; id: string },
  ) {
    rows.push({
      name,
      ...sessionStatus(view),
      metrics: sessionActivityMetrics(view),
      assignments: parent ? delegatedTurns(view, parent.view, parent.id, parent.name,
        (question, result) => ({ question, answer: inspectionText(result) })) : [],
      tools: calls(view).filter(visibleTool).map(c => {
        const tool = c.name.split("__").at(-1)!;
        const delegated = c.kind === "agent";
        const { input, output } = activityPayload(c);
        const details = delegated ? {
          request: inspectionText(input && typeof input === "object" && "message" in input ? input.message : undefined),
          result: inspectionText(output),
        } : operatorPreview(tool, input, output);
        return {
          ...details,
          name: c.name,
          delegation: delegated || undefined,
          status: c.state,
          failure: c.state === "failed" ? inspectFailure(c.error, !!details.result) : undefined,
          start: c.startedAt,
          end: c.endedAt,
          inputNotice: referenceNotice(c.inputRef),
          outputNotice: referenceNotice(c.outputRef),
        };
      }),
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
        visit(child.name, o.conversation.view, o.conversation.agents, { name, view, id: child.sessionId });
      }
    }
  }
  visit(coordinatorLabel, view, agents);
  return <ActivityInspector report={{ agents: rows }} />;
}
