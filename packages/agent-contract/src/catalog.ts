export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type FieldSchema = Record<string, unknown>;
export interface Capability {
  /** Service name shown next to operations discovered for this caller. */
  service?: string;
  label?: string;
  name: string;
  description: string;
  schema?: FieldSchema;
  outputSchema?: FieldSchema;
  limitations?: string;
  /** Reviewed logical path relative to the application. */
  source?: string;
  /** Public attribution only. Missing means the caller was not published. */
  roleIds?: string[];
  conditional?: boolean;
  deferred?: boolean;
  /** Public description of the context needed to invoke this action. */
  condition?: string;
  /** Only fields that differ for a caller, including Eve's mounted runtime ID. */
  byRole?: Record<string, { name?: string; description?: string; schema?: FieldSchema; deferred?: boolean }>;
}
// Keep the public catalog key when a role has a different runtime name.
export type RoleTool = Capability & { catalogKey?: string };
export function toolKey(tool: RoleTool) { return tool.catalogKey ?? tool.name; }

export function toolsForRole(tools: Capability[], id?: string): RoleTool[] {
  if (id === undefined) return tools;
  return tools.filter((t) => t.roleIds?.includes(id)).map((tool) =>
    tool.byRole?.[id] ? { ...tool, ...tool.byRole[id], catalogKey: tool.name } : tool,
  );
}

/** Effective generation settings only. Omitted settings mean the resolver is unknown. */
export interface ModelSettings {
  model: string;
  modelSource: "explicit" | "inherited" | "default";
  /** No effort specified means the provider chooses. */
  reasoning?: string;
  reasoningSource: "explicit" | "inherited" | "default";
  contextWindow?: number;
}
/** Configuration visible to the operator. Live action availability comes from ToolCatalog. */
export interface Integration {
  id: string;
  name: string;
  kind: "channel" | "service";
  status: "configured" | "not-configured" | "unavailable" | "unknown";
  description?: string;
  roleIds?: string[];
  mcp?: boolean;
}
export interface AgentRole {
  kind?: "lead" | "delegate" | "agent";
  id: string;
  name: string;
  activation: string;
  /** Published guide names for directory search. Guide contents stay in the profile. */
  skills?: string[];
  model?: string;
  settings?: ModelSettings;
  description: string;
  scope?: string;
  systemInstructions?: string;
  runtimeContext?: string;
  /** Preview from published role tools. The model receives only guidance for tools resolved on that call. */
  toolProfile?: { guidance: string; scripts?: string[] };
  publicInstructions?: string;
}
export interface EntryPoint {
  channel: string;
  description: string;
  /** An implementation detail of the channel, outside the agent's tool set. */
  internalTool?: Capability;
}
export interface ToolCatalog {
  tools: Capability[];
  notices: string[];
  /** Dashboard discovery only. No tokens, connection URLs or user identifiers. */
  connections?: {
    id: string;
    name: string;
    status: "not-configured" | "unavailable" | "connected" | "expired";
    linked?: boolean;
    checkedAt?: string;
    actions: number;
    account?: string;
    description?: string;
    setup?: string;
    /** Configuration only. No action discovery or account details for another identity. */
    contexts?: {
      id: string;
      name: string;
      status: "configured" | "not-configured" | "unavailable";
    }[];
  }[];
}

/** Public documentation for product behavior outside the model's instructions.
 * Descriptors are never executed. Source paths are labels relative to the agent package.
 */
export interface AgentBehavior {
  id: string;
  kind: "script" | "check" | "hook" | "automation" | "integration" | "storage" | "handoff";
  name: string;
  trigger: string;
  description: string;
  source: string;
  /** If this source is already published by a skill, show its read-only content. */
  skill?: string;
  /** Reviewed, static agent guidance, e.g. the suggested workspace layout. */
  instructions?: string;
  /** Affected roles. Omit for whole-agent behavior. */
  roleIds?: string[];
  /** Declare local names. The Eve projection publishes exact catalog keys for the matching roles. */
  tools?: string[];
  /** Related behavior IDs in this definition. These are links, not execution order. */
  related?: string[];
}

export interface DatabaseTable {
  name: string;
  label: string;
  primary?: boolean;
  links?: readonly { from: string; table: string; to: string }[];
}

export interface Definition {
  /** Optional directory facets. Access is resolved independently for each resource. */
  groups?: string[];
  /** Publishable team guidance keyed by group name. Never include private instructions. */
  teamGuides?: Record<string, string>;
  /** Short published examples for local directory search. */
  examples?: string[];
  resources?: import("./results.ts").WorkspaceResource[];
  behaviors?: AgentBehavior[];
  schedules?: { name: string; cron: string; timezone?: string }[];
  hasStatus?: boolean;
  workspaceSchedules?: { audience: string; ownerReminders: boolean };
  scheduling?: { state: "ready" } | { state: "checks_only" } | { state: "setup_required"; message?: string };
  hasResults?: boolean;
  dashboardChat?: boolean;
  sharedWorkspace?: boolean;
  databaseScope?: string;
  attachedDatabases?: { id: string; label: string; folder: string; tables?: readonly DatabaseTable[] }[];
  conversation?: { field: string; placeholder: string };
  catalogNotice?: string;
  workspace?: boolean;
  phases?: { prepare?: string; run?: string; finish?: string };
  concurrency?: number;
  kind?: "agent" | "workflow";
  id: string;
  version: string;
  name: string;
  description: string;
  inputSchema: FieldSchema;
  outputSchema: FieldSchema;
  example: Json;
  entryPoints?: EntryPoint[];
  integrations?: Integration[];
  /** Agents that can only be used through their registered channel. */
  channelOnly?: { channel: string; examples: string[] };
  roles?: AgentRole[];
  capabilities?: Capability[];
  /** Optional resourceId links a grant to an independently authorised workspace view. */
  access?: { resourceId?: string; resource: string; actor: string; actions: string; scope: string; status: string }[];
  hasProviderTools?: boolean;
  instructions?: string;
  model?: string;
  settings?: ModelSettings;
  skills?: string[];
  /** Explicitly published, read-only skill content. Never inspect session files. */
  skillBundles?: {
    name: string;
    description: string;
    guides: Record<string, string>;
    files: Record<string, string>;
  }[];
  steps?: string[];
  delegation?: boolean;
  publicInstructions?: string;
  agentIds?: string[];
}
