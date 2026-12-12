import { createMCPClient, type CallToolResult, type MCPClient, type MCPClientConfig } from "@ai-sdk/mcp";

/** Give a workflow step one MCP session for tool discovery and execution. */
export async function withMcpClient<T>(
  transport: MCPClientConfig["transport"],
  run: (client: MCPClient) => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  const client = await createMCPClient({
    transport,
    protocolVersionDiscovery: false,
    initializationOptions: { timeout: 15_000, signal },
  });
  try {
    return await run(client);
  } finally {
    await client.close();
  }
}

export function readMcpResult(result: CallToolResult): unknown {
  if (result.isError) throw new Error("The MCP tool reported an error.");
  if (result.structuredContent !== undefined) return result.structuredContent;
  const text = Array.isArray(result.content)
    ? result.content.flatMap((part) => part?.type === "text" ? [part.text] : []).join("\n")
    : undefined;
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}
