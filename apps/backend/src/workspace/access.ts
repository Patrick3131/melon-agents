import { collections } from "./knowledge";
import { installations } from "../installation";
import { readRun } from "../store";
import type { WorkspaceResolver } from "./session";

export const workspaceGrant: WorkspaceResolver = async session => {
  if (!session.auth.current) return null;
  for (const { agent, access, sharedWorkspace } of installations) {
    const scope = await access?.(session);
    if (!scope) continue;
    const id = agent.definition.id;
    async function authorize(grant: { audience: string; author: string; writable: boolean }) {
      if (!sharedWorkspace?.knowledge || grant.audience !== sharedWorkspace.audience)
        return { ...grant, agent: id };
      const knowledge = await collections(sharedWorkspace.knowledge, {
        kind: "agent", session, author: grant.author, audience: grant.audience,
      });
      return { ...grant, agent: id, knowledge };
    }
    if ("audience" in scope) return authorize(scope);
    const run = await readRun(scope.run);
    if (!run || run.status !== "running" || run.agentId !== id ||
        (scope.owner !== undefined && scope.owner !== (run.conversationId ?? run.id))) return null;
    return authorize({
      audience: sharedWorkspace?.audience ?? "run/" + (run.conversationId ?? run.id),
      author: session.parent ? "specialist" : "coordinator",
      writable: true,
    });
  }
  return null;
};
