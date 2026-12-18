export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type FieldSchema = Record<string, unknown>;
export interface Capability {
  label?: string;
  name: string;
  description: string;
  schema?: FieldSchema;
  /** Public attribution only. Missing means the caller was not published. */
  roleIds?: string[];
  conditional?: boolean;
  /** Only fields that differ for a caller, including Eve's mounted runtime ID. */
  byRole?: Record<string, { name?: string; description?: string; schema?: FieldSchema }>;
}
export interface AgentRole {
  kind?: "lead" | "delegate" | "agent";
  id: string;
  name: string;
  activation: string;
  model?: string;
  description: string;
  scope?: string;
  systemInstructions?: string;
  runtimeContext?: string;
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
}

export interface Definition {
  schedules?: { name: string; cron: string; timezone?: string }[];
  hasStatus?: boolean;
  scheduling?: { state: "ready" } | { state: "checks_only" } | { state: "setup_required"; message?: string };
  hasResults?: boolean;
  dashboardChat?: boolean;
  sharedWorkspace?: boolean;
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
  /** Agents that can only be used through their registered channel. */
  channelOnly?: { channel: string; examples: string[] };
  roles?: AgentRole[];
  capabilities?: Capability[];
  access?: { resource: string; actor: string; actions: string; scope: string; status: string }[];
  hasProviderTools?: boolean;
  instructions?: string;
  model?: string;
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
