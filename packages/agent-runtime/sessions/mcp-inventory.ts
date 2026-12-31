import { createParser } from "eventsource-parser";
import { z } from "zod";

// The host and the dynamic Eve filter use the same authorized inventory for
// stateless HTTP MCP services. Sessions and credentials are never cached here.
const listing = z.object({
  nextCursor: z.string().optional(),
  tools: z.array(z.object({
    name: z.string(), description: z.string().optional(), inputSchema: z.record(z.string(), z.unknown()),
    outputSchema: z.record(z.string(), z.unknown()).optional(),
    annotations: z.object({readOnlyHint:z.boolean().optional(), destructiveHint:z.boolean().optional()}).optional(),
  })),
});

export async function inventory(binding: { resource: string; token: string }, signal: AbortSignal, matches: (op: string) => boolean) {
  const tools: z.infer<typeof listing>["tools"] = [];
  const seen = new Set<string>();
  let cursor: string | undefined;
  do {
    if (seen.size >= 100) throw Error("Tool listing too long");
    const requestId = seen.size + 1;
    const response = await fetch(binding.resource, {
      method: "POST", redirect: "error", signal, cache: "no-store",
      headers: { authorization: "Bearer " + binding.token, "content-type": "application/json",
        accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-11-25" },
      body: JSON.stringify({ jsonrpc: "2.0", id: requestId, method: "tools/list", params: { cursor } }),
    });
    if (response.status === 401) throw Error("Unauthorized");
    if (!response.ok) throw Error("Tool discovery failed");
    const raw = await response.text();
    const messages: string[] = [];
    if (response.headers.get("content-type")?.includes("text/event-stream"))
      createParser({onEvent: event => messages.push(event.data)}).feed(raw + "\n\n");
    else messages.push(raw);
    const result = messages.map(line => JSON.parse(line)).find(frame => frame.id === requestId)?.result;
    const page = listing.parse(result);
    tools.push(...page.tools.filter(tool => matches(tool.name)));
    cursor = page.nextCursor;
    if (cursor && seen.has(cursor)) throw Error("Repeated MCP cursor");
    if (cursor) seen.add(cursor);
  } while (cursor);
  return tools;
}
