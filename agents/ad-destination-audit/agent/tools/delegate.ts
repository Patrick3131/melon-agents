import {
  defineDynamic,
  defineWorkflowTool,
  type WorkflowToolContext,
  type WorkflowStepToolContext,
} from "eve/tools";
import type { z } from "zod";
import {
  beginAssignment,
  finishAssignment,
  canDelegate,
  delegate as spec,
  delegateInput as input,
} from "../lib/native.js";

// Both standalone and hosted builds compile this workflow in the Eve app tree.
const delegate = defineWorkflowTool({
  description: spec.description,
  inputSchema: input,
  execute,
});
async function execute(params: z.infer<typeof input>, ctx: WorkflowToolContext) {
  "use workflow";
  const assignment = await prepare(ctx, params);
  if ("value" in assignment) return assignment.value;
  let ok = false;
  try {
    const investigator = ctx.agent(ctx.toolName.replace(/delegate$/, "investigator"));
    const delivery = await investigator.send(assignment.message, { signal: ctx.abortSignal });
    ok = (await delivery.result()).status === "completed";
  } catch {
    if (ctx.abortSignal.aborted) throw Error("Audit cancelled");
  }
  return settle(ctx, ok);
}
async function prepare(ctx: WorkflowStepToolContext, args: z.infer<typeof input>) {
  "use step";
  return beginAssignment(ctx, args);
}
async function settle(ctx: WorkflowStepToolContext, ok: boolean) {
  "use step";
  return finishAssignment(ctx, ok);
}
export default defineDynamic((ctx) => (canDelegate(ctx) ? delegate : null));
