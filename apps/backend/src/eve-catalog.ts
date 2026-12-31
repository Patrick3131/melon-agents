import { databaseScope } from "./workspace/databases";
import { toolLabel } from "@melon/agent-runtime/inspection";
import { roleSettings } from "@melon/agent-runtime";
import { workspaceFolders, workspaceResources, type Installation, type KnowledgeSource } from "@melon/agent-runtime/host";
import { Client, type AgentInfoResult } from "eve/client";
import { createHmac, timingSafeEqual } from "node:crypto";
import type { Agent, Definition, Integration } from "@melon/agent-contract";
import { projectEve as project } from "@melon/agent-contract/eve";
import { databaseDescriptor, documentDescriptor, lessonDescriptor } from "@melon/agent-runtime/sandbox-tools";
import { explorerInstallation } from "./workspace/explorer";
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

export function projectEve(def: Definition, options: NonNullable<Agent["eve"]>, info: AgentInfoResult,
  view: "profile" | "directory" = "profile", knowledge: readonly KnowledgeSource[] = [], database = false) {
  const sharedGuide = knowledge.some(source => source.id === "guide" && source.document && !source.document.writerRoles && source.access({kind:"dashboard", mode:"local"}) === "write");
  const writers = knowledge.flatMap(source => source.lesson ? [] : source.document?.writerRoles ?? []);
  const lessons = knowledge.flatMap(source => source.lesson ? source.document?.writerRoles ?? [] : []);
  const tools = {
    ...workspaceTools,
    ...(database && { workspace_database: databaseDescriptor }),
    ...(lessons.length && { save_lessons: { ...lessonDescriptor, roleIds: lessons } }),
    ...((sharedGuide || writers.length) && { save_document: sharedGuide ? documentDescriptor : { ...documentDescriptor, roleIds: writers } }),
  };
  const { models } = options;
  return project(def, options, info, def.workspace === false ? undefined : tools, view,
    models ? child => roleSettings(models, child) : undefined);
}

export async function publicDefinition(entry: Installation, view: "profile" | "directory" = "profile"): Promise<Definition> {
  const { agent, sharedWorkspace } = entry;
  if (!agent.eve) return agent.definition;
  try {
    return projectEve(agent.definition, agent.eve, await inspect(), view, sharedWorkspace?.knowledge, !!databaseScope(agent.definition.id, sharedWorkspace));
  } catch {
    console.warn("Eve catalog inspection unavailable for", agent.definition.id);
    return {
      ...agent.definition,
      catalogNotice: "Live role and tool information is unavailable. Reload to retry.",
    };
  }
}

function slackStatus(config: NonNullable<Installation["slack"]>): Integration["status"] {
  try {
    const { team, users, workspaceMembers, botToken, signingSecret, channels, restrictChannels, dms } = config();
    const channel = dms !== "only" && (users !== "channel" && !restrictChannels || channels?.length);
    const direct = dms !== false && users !== "channel";
    return team && botToken && signingSecret && (workspaceMembers || users.length) && (channel || direct)
      ? "configured" : "not-configured";
  } catch {
    return "unavailable";
  }
}

function integrations(entry: Installation) {
  const roleIds = [entry.agent.eve?.lead?.id ?? "coordinator"];
  const items: Integration[] = [];
  if (entry.conversations?.dashboardChat)
    items.push({ id: "dashboard", name: "Dashboard", kind: "channel", roleIds, status: "configured" });
  if (entry.slack) items.push({
    id: "slack", name: "Slack", kind: "channel", roleIds, status: slackStatus(entry.slack),
    description: "Messages from permitted users. The operator manages the Slack app and its audience.",
  });
  if (entry.connections?.integration) items.push(entry.connections.integration);
  if (entry.integrations) items.push(...entry.integrations());
  // Do not spread an installation's resolver, credentials or account metadata.
  return items.length ? items.map(({ id, name, kind, status, description, roleIds, mcp }) =>
    ({ id, name, kind, status, description, roleIds, mcp })) : undefined;
}

// Recompute viewer grants on every read. Only Eve's installation info is cached.
export function catalogServices(entry: Installation, mode: "local" | "private" | undefined) {
  const local = mode === "local";
  const resources = [
    ...(local ? workspaceResources(entry.resources) ?? [] : []),
    ...(mode ? workspaceFolders(local ? explorerInstallation(entry) : entry, mode) : []),
  ];
  return {
    ...(local && entry.connections && { hasProviderTools: true }),
    integrations: local ? integrations(entry) : undefined,
    ...(mode && entry.sharedWorkspace && { workspace: true }),
    attachedDatabases: local ? entry.sharedWorkspace?.attachedDatabases?.filter(item =>
      entry.sharedWorkspace?.knowledge?.some(folder => folder.id === item.folder && folder.access({ kind:"dashboard", mode:"local" }))
    ).map(({ id, label, folder, tables, fields }) => ({ id, label, folder,
      tables: tables?.filter(t => Object.hasOwn(fields, t.name)).map(({ name, label, primary, links }) => ({
        name, label, primary, links: links?.filter(link => fields[name].includes(link.from) &&
          Object.hasOwn(fields, link.table) && fields[link.table].includes(link.to))
          .map(({ from, table, to }) => ({ from, table, to })),
      })),
    })) : undefined,
    databaseScope: local ? databaseScope(entry.agent.definition.id, entry.sharedWorkspace) : undefined,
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
