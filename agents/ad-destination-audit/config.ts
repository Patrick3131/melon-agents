import type { AgentModels } from "@melon/agent-contract";

// Only the audited delegate tool may dispatch investigations.
export const investigatorOptions = { tool: false } as const;

// Leave undefined to inherit the deployment default or the lead's model.
export const models: AgentModels<"investigator"> = {
  lead: undefined,
  subagents: {
    investigator: undefined,
  },
};

export function mcpToken() {
  const token = process.env.AUDIT_MCP_TOKEN?.trim();
  if (!token) throw new Error("Set AUDIT_MCP_TOKEN to a private random token before starting the server.");
  return token;
}

export function evidenceRoot() {
  return process.env.AUDIT_EVIDENCE_ROOT || "audit-evidence";
}
export function cliKey() {
  return process.env.AUDIT_CLI_KEY;
}
export function serverPort() {
  return process.env.PORT || "3000";
}

export function serverEnvironment(port: string, origin: string, key: string, evidence: string) {
  return {
    ...process.env,
    PORT: port,
    WORKFLOW_LOCAL_BASE_URL: origin,
    AUDIT_CLI_KEY: key,
    AUDIT_EVIDENCE_ROOT: evidence,
  };
}
