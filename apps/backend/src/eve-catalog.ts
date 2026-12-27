import { toolLabel } from "@melon/agent-runtime/inspection";
import { workspaceFolders, workspaceResources, type Installation } from "@melon/agent-runtime/host";
import { Client, type AgentInfoResult } from "eve/client";
import { createHmac, timingSafeEqual } from "node:crypto";
import type { Agent, Definition } from "@melon/agent-contract";
import { projectEve as project } from "@melon/agent-contract/eve";
import { workspaceTools } from "./workspace/tools";
import { localEve } from "./config";

function inspectionKey() {
  const { key } = localEve();
  if (!key || key.length < 32) throw Error("Missing backend session key");
  return createHmac("sha256", key).update("workbench/eve-info").digest("hex");
}

// Only the workbench server may use this credential, and only for inspection.
export function isInspection(request: Request) {
  if (request.method !== "GET" || new URL(request.url).pathname !== "/eve/v1/info") return false;
  const token = request.headers
    .get("authorization")
    ?.match(/^Bearer catalog\.([a-f0-9]{64})$/)?.[1];
  return !!token && timingSafeEqual(Buffer.from(token), Buffer.from(inspectionKey()));
}

let pending: Promise<AgentInfoResult> | undefined;
function inspect() {
  // A new server process is started on each Eve build. Retry transient failures.
  return (pending ??= new Client({
    baseUrl: localEve().origin,
    auth: { bearer: "catalog." + inspectionKey() },
  })
    .info({ signal: AbortSignal.timeout(3000) })
    .catch((error) => {
      pending = undefined;
      throw error;
    }));
}

export function projectEve(def: Definition, options: NonNullable<Agent["eve"]>, info: AgentInfoResult) {
  return project(def, options, info, def.workspace === false ? undefined : workspaceTools);
}

export async function publicDefinition(agent: Agent, view: "profile" | "directory" = "profile"): Promise<Definition> {
  if (!agent.eve) return agent.definition;
  try {
    return project(agent.definition, agent.eve, await inspect(),
      agent.definition.workspace === false ? undefined : workspaceTools, view);
  } catch {
    console.warn("Eve catalog inspection unavailable for", agent.definition.id);
    return {
      ...agent.definition,
      catalogNotice: "Live role and tool information is unavailable. Reload to retry.",
    };
  }
}

// Recompute viewer grants on every read. Only Eve's installation info is cached.
export function catalogServices(entry: Installation, mode: "local" | "private" | undefined) {
  const local = mode === "local";
  const resources = [
    ...(local ? workspaceResources(entry.resources) ?? [] : []),
    ...(mode ? workspaceFolders(entry, mode) : []),
  ];
  return {
    ...(local && entry.connections && { hasProviderTools: true }),
    ...(mode && entry.sharedWorkspace && { workspace: true }),
    sharedWorkspace: !!mode && !!entry.sharedWorkspace,
    hasStatus: !!entry.status,
    workspaceSchedules: local && entry.workspaceSchedules ? {
      audience: entry.workspaceSchedules.audience,
      ownerReminders: !!entry.scheduleTool && entry.scheduling?.state === "ready",
    } : undefined,
    scheduling: !local ? undefined
      : entry.workspaceSchedules ? { state: "ready" }
      : entry.scheduling?.state === "checks_only" ? (entry.status ? entry.scheduling : undefined)
      : entry.scheduleTool ? entry.scheduling ?? { state: "ready" } : undefined,
    hasResults: local && !!(entry.results || resources.some(resource => !resource.folder)),
    resources: resources.length ? resources : undefined,
    dashboardChat: local && !!entry.conversations?.dashboardChat,
  } satisfies Partial<Definition>;
}

// Project only services the current workbench can use. Routes still authorize each request.
export function catalogEntry(
  definition: Definition,
  entry: Installation,
  access: boolean | "private",
  installed: readonly Installation[] = [entry],
): Definition {
  // Static scheduler adapters belong to dashboard channels, regardless of which agent registered them.
  const transports = new Set(installed.flatMap(i => [i.scheduleTool, i.workspaceSchedules?.adapter]));
  return {
    ...definition,
    capabilities: definition.capabilities?.filter(tool => !transports.has(tool.name)).map(tool => {
      const label = toolLabel(tool.name, entry.agent.eve?.mount, entry.conversations?.toolLabels);
      return label ? { ...tool, label } : tool;
    }),
    ...(entry.skillBundles && { skillBundles: entry.skillBundles }),
    ...catalogServices(entry, access === true ? "local" : access || undefined),
  };
}
