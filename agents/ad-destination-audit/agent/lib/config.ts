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
