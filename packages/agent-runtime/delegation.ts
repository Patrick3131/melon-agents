import { createHash } from "node:crypto";
import { z } from "zod";
import type { AgentTool, ExecutionActor, Json, RunContext, WorkHost } from "@melon/agent-contract";

export const delegateInput = z.strictObject({
  objective: z.string().trim().min(1),
  targets: z.array(z.string().min(1)).min(1),
});
export const delegateCapability = {
  name: "delegate",
  description:
    "Assign a specific objective and target IDs to an independent agent. Returns a compact result when finished. Optional.",
  inputSchema: z.toJSONSchema(delegateInput),
};

// Construct once per lead. The agent supplies the target authorization and
// scoped tool factory. Never expose the parent's ambient tools to a child.
export function delegationTool(
  host: Pick<WorkHost, "scope" | "checkpoint">,
  parentId: string,
  allowed: (target: string) => boolean,
  work: (actor: ExecutionActor, targets: string[], context: RunContext) => Promise<Json>,
): AgentTool {
  const busy = new Set<string>();
  return {
    ...delegateCapability,
    async execute(input, child) {
      const parsed = delegateInput.safeParse(input);
      if (!parsed.success) return { error: "Provide an objective and target IDs." };
      const { objective } = parsed.data;
      const targets = [...new Set(parsed.data.targets)].sort();
      if (!targets.every(allowed)) return { error: "Choose only targets in this assignment." };
      if (targets.some((t) => busy.has(t)))
        return { error: "Overlapping work in progress. Check results before delegating again." };
      const id =
        "actor-" +
        createHash("sha256")
          .update(JSON.stringify([parentId, objective, targets]))
          .digest("hex")
          .slice(0, 32);
      const actor: ExecutionActor = { id, parentId, role: "delegate", label: objective, objective };
      const ctx = host.scope(id);
      targets.forEach((t) => busy.add(t));
      try {
        if (ctx.isActive && !(await ctx.isActive())) throw new Error("Inactive run");
        const prior = await host.checkpoint?.(id);
        if (prior !== undefined) return prior;
        await ctx.report("start", objective, { actor, taskTitle: objective, targets });
        const result = await work(
          actor,
          targets,
          child ? { ...ctx, assessWithTools: (request) => child(request, ctx) } : ctx,
        );
        if (ctx.isActive && !(await ctx.isActive())) throw new Error("Inactive run");
        await host.checkpoint?.(id, result);
        await ctx.report("end", "Assignment completed", {
          kind: "actor-end",
          status: "completed",
          output: result,
        });
        return result;
      } catch {
        await ctx.report("error", "Assignment interrupted", { kind: "actor-end", status: "failed" });
        return {
          error: "Assignment interrupted. Check saved results and retry outstanding work.",
          targets,
        };
      } finally {
        targets.forEach((t) => busy.delete(t));
      }
    },
  };
}
