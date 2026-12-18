import { workflow } from "eve/tools/workflow";
export default workflow({ mode: "execute", tools: true });

export const workflowGuide = `Use direct tools for simple lookups. Consider workflow for repeated calls, parallel lookups and filtering large results. Use await tools.toolName(args) with the exact exposed name. Use search() directly for discovery. Await every started call before returning. Process structured records in JavaScript and return only relevant evidence, source IDs, gaps and next steps. Respect tool permissions and rate limits. Check completed operations before retrying a partial failure.`;
