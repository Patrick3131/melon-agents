import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { defineAgent, type Agent } from "@melon/agent-contract";
import { assessWithTools, checkModel } from "./assessment";

export function instructionAgent(options: {
  id: string; description: string; instructions: string; example: { message: string };
}) {
  const output = z.strictObject({ answer: z.string().min(1) });
  return defineAgent({
    meta: { id: options.id, name: options.id.replaceAll("-", " "), version: "0.1.0",
      description: options.description, instructions: options.instructions },
    input: z.strictObject({ message: z.string().trim().min(1) }),
    output: z.string(),
    example: options.example,
    async run(input, context) {
      if (!context?.assessWithTools) throw new Error("A model is required.");
      const result = await context.assessWithTools({
        instructions: options.instructions, input, tools: [], outputSchema: z.toJSONSchema(output),
      });
      return output.parse(result).answer;
    },
  });
}

export async function runInstruction(agent: Agent) {
  const arg = process.argv[2];
  if (!arg || arg === "--help") {
    console.log("Usage: " + agent.definition.id + " --example | <input.json>");
    return;
  }
  const input = agent.validate(arg === "--example" ? agent.definition.example : JSON.parse(await readFile(arg, "utf8")));
  checkModel();
  const report = async () => {};
  const result = await agent.run(input, { report, assessWithTools: assessWithTools(randomUUID(), report, async () => true) });
  console.log(agent.finish([result]));
}
