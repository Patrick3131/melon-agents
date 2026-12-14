import { isAssessment } from "../../agent/lib/native.js";
import { defineDynamic, defineWorkflowTool } from "eve/tools";
import { input } from "../../contracts/input";

const action = defineWorkflowTool({
  description: "Audit active ads for one or more advertiser domains.",
  inputSchema: input,
  execute,
});
export default defineDynamic((ctx) => (isAssessment(ctx.session) ? null : action));
async function execute(request: { domains: string[]; country?: string }) {
  "use workflow";
  return review(request);
}

async function review(request: { domains: string[]; country?: string }) {
  "use step";
  const { runAgentAudit } = await import("../../agent/lib/run.js");
  return runAgentAudit(request);
}

// Retrying the whole audit automatically could repeat paid provider calls.
review.maxRetries = 0;
