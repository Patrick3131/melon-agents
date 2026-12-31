import { databaseScope } from "./databases";
import { agentGuide, teamOf } from "./guide-source";
import { collections } from "./knowledge";
import { installations } from "../installation";
import { readRun, sql } from "../store";
import { inheritsWorkspace, type WorkspaceResolver } from "./session";

export const workspaceGrant = roleGrant();

export function roleGrant(role?: string): WorkspaceResolver {
  return async session => {
    if (!session.auth.current) return null;
    for (const { agent, access, sharedWorkspace } of installations) {
      const mount = session.auth.current.attributes.melonMount;
      if (session.parent && mount && mount !== agent.eve?.mount) continue;
      // Eve supplies lineage. The extension binds the specialist name, never the model.
      if (role !== undefined) {
        if (!session.parent?.sessionId || !session.parent.rootSessionId || !role || !mount ||
            mount !== agent.eve?.mount || !Object.hasOwn(agent.eve?.subagents ?? {}, role) ||
            agent.eve?.subagents?.[role]?.workspace === "none") continue;
      } else if (session.parent && Object.values(agent.eve?.subagents ?? {})
          .some(child => child.workspace === "none")) continue;
      const actor = session.parent ? role : "coordinator";
      const scope = await access?.(session, actor, sql);
      if (!scope) continue;
      const id = agent.definition.id;
      async function authorize(grant: { audience: string; author: string; writable: boolean; binding?: string }) {
        const teamAllowed = sharedWorkspace?.teamFiles?.allow?.(session) !== false;
        const writable = teamAllowed && grant.writable;
        const database = teamAllowed && sharedWorkspace?.audience === grant.audience
          ? databaseScope(id, sharedWorkspace) : undefined;
        if (sharedWorkspace?.teamFiles && grant.audience !== sharedWorkspace.audience)
          throw Error("Workspace access changed");
        if (!sharedWorkspace?.knowledge || grant.audience !== sharedWorkspace.audience)
          return { ...grant, writable, agent: id, database, actor };
        const sources = sharedWorkspace.knowledge.filter(source =>
          teamAllowed || source.id !== "team");
        const knowledge = await collections(sources, {
          kind: "agent", session, role: actor, author: grant.author, audience: grant.audience, query: sql,
        });
        if (!writable) for (const source of knowledge) source.writable = false;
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
        const teamRoot = !teamAllowed ? null : sharedWorkspace.teamFiles && knowledge.find(s => s.id === "team")?.root;
        if (sharedWorkspace.teamFiles && teamAllowed && !teamRoot) throw Error("Team workspace unavailable");
        const references = teamRoot && knowledge.some(s => s.id === "instructions" && s.root)
          ? sharedWorkspace.references : undefined;
        return { ...grant, references, writable, agent: id, team: sharedWorkspace.teamFiles?.id ?? teamOf(agent), database, knowledge, actor, teamRoot, connected: sharedWorkspace.teamFiles?.connected?.folder };
      }
      if ("audience" in scope) {
        const grant = await authorize(scope);
        return await inheritsWorkspace(session, grant) ? grant : null;
      }
      const run = await readRun(scope.run);
      if (!run || run.status !== "running" || run.agentId !== id ||
          (scope.owner !== undefined && scope.owner !== (run.conversationId ?? run.id))) return null;
      const grant = await authorize({
        audience: sharedWorkspace?.audience ?? "run/" + (run.conversationId ?? run.id),
        author: session.parent ? "specialist" : "coordinator",
        writable: true,
      });
      return await inheritsWorkspace(session, grant) ? grant : null;
    }
    return null;
  };
}
