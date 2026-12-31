import type { AgentRole, Definition } from "@melon/agent-contract";

type Entry = { id: string; name: string; group: string; keywords?: string };
export type ReadingPosition = { query: string; top: number; selected?: string };

const normalize = (text: string) => text.replace(/[-_]/g, " ").trim().toLowerCase();

// An explicit link never falls through to a different tool. The selection in
// memory is only a preference, scoped to this team, agent, role and panel.
export function inspect<T extends Entry>(entries: T[], position: ReadingPosition, target?: string) {
  const query = normalize(position.query);
  const matches = !query ? entries : entries.filter(item =>
    normalize([item.group, item.name, item.id, item.keywords].join(" ")).includes(query));
  const linked = target ? entries.find(item => encodeURIComponent(item.id) === target) : undefined;
  const selected = target ? linked : matches.find(item => item.id === position.selected) ?? matches[0];
  return { matches, selected, missing: !!target && !linked };
}

export function roleSettings(def: Definition, role?: AgentRole) {
  const lead = !role || role.kind === "lead";
  const settings = role?.settings ?? (lead ? def.settings : undefined);
  const source = (kind?: "explicit" | "inherited" | "default") =>
    kind === "inherited" ? "Inherited from " + def.name : kind === "default" ? "Default" : undefined;
  return {
    model: settings?.model ?? role?.model ?? (lead ? def.model : undefined) ?? "Unknown",
    modelSource: source(settings?.modelSource),
    reasoning: settings?.reasoning ?? (settings?.reasoningSource === "default" ? "Provider default" : "Unknown"),
    reasoningSource: settings?.reasoning ? source(settings.reasoningSource) : undefined,
    contextWindow: settings?.contextWindow,
  };
}

export function integrationsForRole(def: Definition, role?: AgentRole) {
  return (def.integrations ?? []).filter(item =>
    !item.roleIds || (role ? item.roleIds.includes(role.id) : !def.roles?.length));
}

export function usesDashboardActions(def: Definition, role?: AgentRole) {
  // A role-aware provider can explicitly limit discovery to certain actors.
  // Older providers publish only the parent and attribute individual actions.
  return def.hasProviderTools && (def.integrations?.some(item => item.mcp)
    ? integrationsForRole(def, role).some(item => item.mcp)
    : !role || role.kind === "lead");
}

export const connectionStates = {
  configured: "Configured",
  "not-configured": "Setup needed",
  unavailable: "Unavailable",
  unknown: "Unknown",
  connected: "Connected",
  expired: "Expired",
};
