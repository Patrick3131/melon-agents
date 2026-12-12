import { defineWorkflowTool } from "eve/tools";
import { input } from "../../contracts/input";

export default defineWorkflowTool({
  description: "Audit active ads for one or more advertiser domains.",
  inputSchema: input,
  async execute(request) {
    "use workflow";
    return review(request);
  },
});

async function review(request: { domains: string[] }) {
  "use step";
  const { runAgentAudit } = await import("../lib/run.js");
  return runAgentAudit(request);
}

// Retrying the whole audit automatically could repeat paid provider calls.
review.maxRetries = 0;
