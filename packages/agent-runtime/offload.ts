import type { SandboxRunOptions } from "eve/sandbox";
import { offloadContent, type ToolModelOutputContext } from "eve/tools";

const offload = offloadContent();

// JustBash 3.6.4 prints a literal %Y for stat. Eve rejects the listing,
// removes the result and inlines it. Adapt only Eve's internal measurement
// command, leaving the agent shell, storage, fallback and eviction untouched.
const listing = String.raw`find /tmp/.eve/tool-results -maxdepth 1 -type f -printf '%T@ %s %p\n' | sed -E 's/^([0-9]+)\.[0-9]+ /\1 /' | head -c 65536`;

export function offloadResearch(output: unknown, ctx?: ToolModelOutputContext) {
  if (!ctx) return offload(output);
  return offload(output, {
    ...ctx,
    async getSandbox() {
      const sandbox = await ctx.getSandbox();
      if (!sandbox) return;
      return new Proxy(sandbox, {
        get(target, key) {
          if (key === "run") return (options: SandboxRunOptions) => {
            const measure = options.command.startsWith("find /tmp/.eve/tool-results ") &&
              options.command.includes('stat -c "%Y %s %n"');
            return target.run(measure ? { ...options, command: listing } : options);
          };
          const value = Reflect.get(target, key);
          return typeof value === "function" ? value.bind(target) : value;
        },
      });
    },
  });
}
