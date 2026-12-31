import type { Agent, Definition } from "@melon/agent-contract";
import type { Installation, KnowledgeCaller, KnowledgeSource } from "../host";
import { openTeamFolder, roleDocuments, roleLessons, type TeamFiles } from "./root";

export type TeamWorkspace = TeamFiles &
  Pick<NonNullable<Installation["sharedWorkspace"]>, "knowledge" | "attachedDatabases" | "movedFolder" | "movedDocument"> & {
    files: Record<string, string>;
    audience?: string;
    allowRoleFiles?: Parameters<typeof roleDocuments>[2];
    lessons?: true | {
      owner?(caller: KnowledgeCaller): string;
      allow?(caller: KnowledgeCaller): boolean;
      verify?(caller: KnowledgeCaller): Promise<unknown>;
    };
  };

// Preserve the existing storage identity for role lessons.
export const lessonAudience = (team: string, owner: string, role: string) => JSON.stringify([team, owner, role]);

function workspaceRoles(agent: Agent) {
  const roles = new Map([["coordinator", agent.definition.name]]);
  for (const [id, role] of Object.entries(agent.eve?.subagents ?? {})) {
    if (role.workspace !== "none") roles.set(id, role.name ?? id);
  }
  return roles;
}

export function teamOf({ definition }: Agent) {
  const memberships = definition.groups?.filter(name => Object.hasOwn(definition.teamGuides ?? {}, name));
  if (memberships && memberships.length > 1) throw Error("Ambiguous workspace team");
  return memberships?.[0];
}

/** Standard team setup. Resolve storage lazily after the host selects its environment. */
export function provisionTeam(entry: Installation, directory: (agent: string, audience: string) => string): Installation {
  const { agent, teamWorkspace: config } = entry;
  const team = teamOf(agent);
  if (config) {
    if (!team || entry.sharedWorkspace) throw Error("Invalid team workspace installation");
    const { files, audience = config.id, lessons, allowRoleFiles = () => true, knowledge = [],
      movedFolder, movedDocument, attachedDatabases, ...teamFiles } = config;
    const root = (scope: string) => directory(agent.definition.id, scope);
    const sources = [roleDocuments(() => root("instructions"), files, allowRoleFiles), ...knowledge];
    if (lessons) {
      const policy = lessons === true ? {} : lessons;
      for (const [role, name] of workspaceRoles(agent)) {
        const source = roleLessons(role, name, caller => {
          if (!caller) throw Error("Lesson unavailable");
          return root(lessonAudience(team, policy.owner?.(caller) ?? audience, role));
        }, caller => (caller.kind === "dashboard" || allowRoleFiles(caller.session)) && (policy.allow?.(caller) ?? true));
        sources.push({ ...source, async open(caller) {
          if (!caller || !source.access(caller)) throw Error("Lesson unavailable");
          await policy.verify?.(caller);
          return source.open(caller);
        } });
      }
    }
    entry = { ...entry, sharedWorkspace: {
      id: "shared", audience, label: team, teamFiles, knowledge: sources,
      movedFolder, movedDocument, attachedDatabases,
    } };
  }
  const shared = entry.sharedWorkspace;
  const files = shared?.teamFiles;
  if (!files) return entry;
  if (!entry.access || !/^[a-z0-9][a-z0-9-]*$/.test(files.id) || shared.document ||
      shared.knowledge?.some(s => s.id === "team" || s.id === "guide" || s.id === "working_documents"))
    throw Error("Invalid team workspace installation");
  const source: KnowledgeSource = {
    id: "team", label: "Workspace", audience: team ?? shared.label,
    collection: { id: files.id, name: team ?? shared.label, shared: true },
    access: caller => caller.kind === "dashboard" && caller.mode !== "local" ? null : "write",
    open: () => openTeamFolder(directory("team/" + files.id, "team"), files),
  };
  const connected = files.connected;
  const valid = (name: string) => /^[\w][\w .-]*$/.test(name);
  if (connected && (["Agents", "TEAM.md"].includes(connected.folder) || !valid(connected.folder) || Object.values(connected.sources).some(p => p && !valid(p))))
    throw Error("Invalid connected workspace path");
  const sources = (shared.knowledge ?? []).map(item => {
    if (!connected || !Object.hasOwn(connected.sources, item.id)) return item;
    const path = connected.sources[item.id];
    return { ...item, workspacePath: connected.folder + (path ? "/" + path : "") };
  });
  return { ...entry, sharedWorkspace: { ...shared, knowledge: [source, ...sources] } };
}

/** Describe registered role capabilities, never infer agent rights from a dashboard login. */
export function workspaceAccess({ agent, sharedWorkspace: shared }: Installation) {
  const rows: NonNullable<Definition["access"]> = [];
  if (!shared) return rows;
  for (const role of workspaceRoles(agent).keys()) {
    // Eve may give a local role a different public catalog ID.
    const actor = (role === "coordinator" ? agent.eve?.lead : agent.eve?.subagents?.[role])?.id ?? role;
    for (const source of shared.knowledge ?? []) {
      const { id, document, workspacePath, lesson } = source;
      const writer = document?.writerRoles?.includes(role);
      if (lesson && !writer) continue;
      if (!lesson && !workspacePath && id !== "team" && id !== "instructions") continue;
      const path = id === "instructions" ? (shared.teamFiles ? "/workspace/Agents" : "/workspace/knowledge/instructions")
        : workspacePath ? "/workspace/" + workspacePath : "/workspace";
      rows.push({
        actor, resourceId: "folder-" + id,
        resource: lesson ? "Role lessons" : id === "team" ? "Team files" : source.label,
        actions: writer || id === "team" ? "Read and write" : "Read only",
        scope: lesson ? "Own role only" : path, status: "",
      });
    }
    if (shared.defaults && !shared.teamFiles && !shared.document)
      rows.push({ actor, resource: "Documents", actions: "Read and write", scope: shared.label, status: "" });
  }
  return rows;
}
