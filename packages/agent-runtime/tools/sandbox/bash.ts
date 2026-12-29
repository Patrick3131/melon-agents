import { defineTool, type ToolContext } from "eve/tools";
import bash from "eve/tools/bash";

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
