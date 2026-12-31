import { databaseScope } from "./databases";
import { agentGuide, teamOf } from "./guide-source";
import { collections } from "./knowledge";
import { installations } from "../installation";
import { readRun, sql } from "../store";
import type { WorkspaceResolver } from "./session";

export const workspaceGrant = roleGrant();

export function roleGrant(role?: string, lessonsOnly = false): WorkspaceResolver {
  return async session => {
    if (!session.auth.current) return null;
    for (const { agent, access, sharedWorkspace } of installations) {
      const mount = session.auth.current.attributes.melonMount;
      if (session.parent && mount && mount !== agent.eve?.mount) continue;
      // Only a registered, mounted specialist may request its own grant. An
      // unbound legacy child never impersonates a coordinator.
      if (role !== undefined) {
        if (!session.parent?.sessionId || !role || !agent.eve?.mount ||
            mount !== agent.eve.mount ||
            !Object.hasOwn(agent.eve.subagents ?? {}, role) ||
            (agent.eve.workspaceRoles && !agent.eve.workspaceRoles.includes(role))) continue;
      } else if (session.parent && (agent.eve?.workspaceRoles ||
          sharedWorkspace?.knowledge?.some(source => source.document?.writerRoles))) continue;
      const actor = session.parent ? role : "coordinator";
      const scope = await access?.(session, actor, sql);
      if (!scope) continue;
      const id = agent.definition.id;
      async function authorize(grant: { audience: string; author: string; writable: boolean; binding?: string }) {
        const writer = !agent.eve?.workspaceWriters || !!actor && agent.eve.workspaceWriters.includes(actor);
        const writable = grant.writable && writer;
        const database = !lessonsOnly && sharedWorkspace?.audience === grant.audience
          ? databaseScope(id, sharedWorkspace) : undefined;
        if (!sharedWorkspace?.knowledge || grant.audience !== sharedWorkspace.audience)
          return { ...grant, writable, agent: id, database, actor };
        const sources = lessonsOnly ? sharedWorkspace.knowledge.filter(source => source.lesson) : sharedWorkspace.knowledge;
        const knowledge = await collections(sources, {
          kind: "agent", session, role: actor, author: grant.author, audience: grant.audience, query: sql,
        });
        if (!writer) for (const source of knowledge) source.writable = false;
        if (sharedWorkspace.knowledge.some(source => source.id === "guide") &&
            knowledge.some(source => source.id === "instructions" && source.root)) {
          // A team may publish an editable root guide at the existing dashboard
          // address. Keep the per-caller navigation and roster on the Eve mount.
          const guide = knowledge.find(source => source.id === "guide");
          if (guide) {
            if (knowledge.some(source => source.id === "team_notes")) throw Error("Reserved guide mount");
            guide.id = "team_notes";
          }
          knowledge.push(await agentGuide(installations, agent, knowledge, writable));
        }
        return { ...grant, writable, agent: id, team: teamOf(agent), database, knowledge, actor };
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
}
