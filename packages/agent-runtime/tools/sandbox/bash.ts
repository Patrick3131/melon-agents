import { defineTool, type ToolContext } from "eve/tools";
import { bashDescription } from "./capabilities";
import nativeBash from "eve/tools/bash";
import { z } from "zod";

// Mounted commands must finish within their authorization and filesystem lock.
// Re-register the override so Eve routes durable Bash starts through the
// same workspace grant as foreground commands. A spread alone bypasses it.
export function guardedBash(run: <T>(context: ToolContext, operation: () => Promise<T>) => Promise<T>) {
  return defineTool({
    ...nativeBash,
    description: bashDescription,
    inputSchema: z.strictObject({
      command: z.string().min(1),
      timeout: z.number().positive().max(120).optional().describe("Time limit in seconds. Defaults to 60."),
    }),
    execute: (input, context) => run(context, async () => {
      const output = await nativeBash.execute({ ...input, timeout: input.timeout ?? 60 }, context);
      if (Symbol.asyncIterator in output) throw Error("Streaming Bash requires a persistent workspace grant");
      return output;
    }),
  });
}

export default guardedBash((_, operation) => operation());
