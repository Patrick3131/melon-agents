import { delegatedTurns, sessionActivityMetrics, sessionStatus, visibleTool } from "@melon/agent-contract/eve-events";
import {
  calls,
  type SessionView,
} from "eve/events";
import type { ConversationState } from "eve/client";
import {
  inspectionText, referenceNotice,
  inspectFailure,
  type AgentInspection,
} from "@melon/agent-contract";
import { ActivityInspector } from "./activity-inspector";

// Reuse authorized useEveAgent views when the tab opens to avoid a second stream per agent.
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
        const restricted = ["bash", "workflow", "read_file", "write_file", "edit_file", "grep", "glob"].includes(tool);
        const delegated = c.kind === "agent";
        const input = delegated && c.input && typeof c.input === "object" && "message" in c.input
          ? c.input.message : c.input;
        return {
          name: c.name,
          delegation: delegated || undefined,
          status: c.state,
          failure: c.state === "failed" ? inspectFailure(c.error) : undefined,
          start: c.startedAt,
          end: c.endedAt,
          request: restricted || c.inputRef?.withheld ? undefined : inspectionText(input === undefined ? c.inputRef?.preview : input, true),
          result: restricted || c.outputRef?.withheld || c.state === "failed" ? undefined : inspectionText(c.output === undefined ? c.outputRef?.preview : c.output),
          inputNotice: restricted ? "Input hidden for privacy." : referenceNotice(c.inputRef),
          outputNotice: restricted ? "Output hidden for privacy." : referenceNotice(c.outputRef),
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
  visit(rootName, view, agents);
  return <ActivityInspector report={{ agents: rows }} />;
}
