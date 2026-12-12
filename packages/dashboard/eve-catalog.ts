import { z } from "zod";
import type { Definition } from "@melon/agent-contract";

const infoSchema = z.object({
  instructions: z.object({
    dynamic: z.array(z.unknown()).optional(),
    static: z.array(z.object({ content: z.string() })),
  }),
  tools: z.object({
    static: z.array(
      z.object({
        name: z.string(),
        description: z.string().optional(),
        inputSchema: z.record(z.string(), z.unknown()).optional(),
      }),
    ),
  }),
  subagents: z.object({
    local: z.array(
      z.object({ name: z.string(), description: z.string().optional(), summary: z.object({ instructions: z.number() }).optional() }),
    ),
  }),
});

export function eveDefinitions(info: unknown, title: string): Definition[] {
  const agent = infoSchema.parse(info);
  const base = {
    version: "current",
    inputSchema: {
      type: "object",
      properties: { message: { type: "string" } },
    },
    outputSchema: {},
    example: { message: "Describe your capabilities." },
  };
  return [
    {
      ...base,
      id: "coordinator",
      name: title,
      description: "Coordinates the project conversation and specialist work.",
      instructions: agent.instructions.static
        .map((i) => i.content)
        .join("\n\n") || (agent.instructions.dynamic?.length ? undefined : ""),
      agentIds: agent.subagents.local.map((a) => a.name),
      capabilities: agent.tools.static.map((t) => ({
        name: t.name,
        description: t.description || "",
        schema: t.inputSchema,
      })),
    },
    ...agent.subagents.local.map((a) => ({
      ...base,
      id: a.name,
      name: a.name,
      description: a.description || "",
      ...(a.summary?.instructions === 0 && { instructions: "" }),
    })),
  ];
}
