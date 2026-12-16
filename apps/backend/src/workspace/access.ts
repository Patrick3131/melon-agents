import { installations } from "../installation";
import { readRun } from "../store";
import type { WorkspaceResolver } from "./session";

export const workspaceGrant: WorkspaceResolver = async session => {
  if (!session.auth.current) return null;
  for (const { agent, access } of installations) {
    const scope = await access?.(session);
    if (!scope) continue;
    const id = agent.definition.id;
    if ("audience" in scope) return { ...scope, agent: id };
    const run = await readRun(scope.run);
    if (!run || run.status !== "running" || run.agentId !== id ||
        (scope.owner !== undefined && scope.owner !== (run.conversationId ?? run.id))) return null;
    return {
      agent: id,
      audience: "run/" + (run.conversationId ?? run.id),
      author: session.parent ? "specialist" : "coordinator",
      writable: true,
    };
  }
  return null;
};
