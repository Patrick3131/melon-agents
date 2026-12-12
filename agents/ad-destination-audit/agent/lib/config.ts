export function mcpToken() {
  const token = process.env.AUDIT_MCP_TOKEN?.trim();
  if (!token) throw new Error("Set AUDIT_MCP_TOKEN to a private random token before starting the server.");
  return token;
}
