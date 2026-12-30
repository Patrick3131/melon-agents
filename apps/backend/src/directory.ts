import type { Definition } from "@melon/agent-contract";
import type { Installation } from "@melon/agent-runtime/host";
import { catalogEntry, catalogServices, publicDefinition } from "./eve-catalog";
import { operator } from "./operator";

/** Project only the selected definition on a detail request. Never call
 * provider tools, read a collection or open a file to build the directory. */
export async function readCatalog(request: Request, installed: readonly Installation[]) {
  const query = new URL(request.url).searchParams;
  const selected = query.get("agent");
  const summary = query.get("summary");
  if ((summary !== null && !["0", "1"].includes(summary)) ||
      query.getAll("agent").length > 1 || query.getAll("summary").length > 1) return;
  const entries = selected === null ? installed : installed.filter(i => i.agent.definition.id === selected);
  if (selected !== null && !entries.length) return;
  const mode = operator(request);
  return Promise.all(entries.map(async entry => {
    if (summary === "1") {
      const def = await publicDefinition(entry, "directory");
      return directoryEntry({ ...def, ...catalogServices(entry, mode),
        skillBundles: entry.skillBundles ?? def.skillBundles });
    }
    return catalogEntry(await publicDefinition(entry), entry, mode === "private" ? mode : !!mode, installed);
  }));
}

// Whitelist directory metadata from the authorized catalog projection. The full
// instructions, executable schemas, guide bodies and resolver data stay off the list.
export function directoryEntry(def: Definition): Definition {
  const {
    id, name, description, version, kind, groups, agentIds, roles, skills, examples, settings, integrations,
    hasStatus, hasProviderTools, hasResults, sharedWorkspace, databaseScope, attachedDatabases, workspace, resources,
    scheduling, workspaceSchedules, channelOnly, conversation, dashboardChat,
  } = def;
  return {
    id, name, description, version, kind, groups, agentIds, settings, integrations,
    hasStatus, hasProviderTools, hasResults, sharedWorkspace, databaseScope, attachedDatabases, workspace, resources,
    scheduling, workspaceSchedules, channelOnly, conversation, dashboardChat,
    examples,
    inputSchema: {}, outputSchema: {}, example: null,
    roles: roles?.map(({ id, name, kind, activation, description, skills, settings }) => ({
      id, name, kind, activation, description, settings,
      skills: skills ?? def.skillBundles?.filter(bundle => Object.hasOwn(bundle.guides, id)).map(bundle => bundle.name),
    })),
    skills: [...new Set([...(skills ?? []), ...(def.skillBundles ?? []).map(skill => skill.name)])],
  };
}
