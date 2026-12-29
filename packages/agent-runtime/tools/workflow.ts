import { workflow } from "eve/tools/workflow";
import { z } from "zod";

import { workflowDescription, workflowInput } from "./workflow-help";

// Keep Eve's own durable admission and resume hooks.
export function workflowTool(exclude?: readonly string[]) {
  return Object.assign(workflow({ mode: "execute", tools: true, exclude }), {
    description: workflowDescription(!!exclude?.length),
    inputSchema: z.strictObject({ js: z.string().describe(workflowInput) }),
  });
}

export default workflowTool();

export const workflowGuide = `Use direct tools for simple lookups. Workflow can calculate, filter or combine independent calls. Return only useful results and check completed operations before retrying a partial failure.`;
