import { defineTool, type ToolContext } from "eve/tools";
import nativeBash from "eve/tools/bash";
import { z } from "zod";

// Mounted commands must finish within their authorization and filesystem lock.
const bash = defineTool({
  ...nativeBash,
  description: "Run a foreground command in the workspace sandbox. Use bash for shell scripts, python3 for standard-library Python or js-exec for JavaScript. Read imported scripts before running them. Use sqlite3 for scratch data only. Returns stdout, stderr and nonzero exit status.",
  inputSchema: z.strictObject({
    command: z.string().min(1),
    timeout: z.number().positive().max(120).optional().describe("Time limit in seconds. Defaults to 60."),
  }),
  execute: (input, context) => nativeBash.execute({ ...input, timeout: input.timeout ?? 60 }, context),
});
export default bash;

// Re-register the override so Eve routes durable Bash starts through the
// same workspace grant as foreground commands. A spread alone bypasses it.
export function guardedBash(run: <T>(context: ToolContext, operation: () => Promise<T>) => Promise<T>) {
  return defineTool({
    ...bash,
    execute: (input, context) => run(context, async () => {
      const output = await bash.execute(input, context);
      if (Symbol.asyncIterator in output) throw Error("Streaming Bash requires a persistent workspace grant");
      return output;
    }),
  });
}
