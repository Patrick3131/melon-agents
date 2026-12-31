// Eve 1.30 regenerates Code Mode's schema during durable registration.
// Share the same hints between the static catalog and the resolved model call.
export const workflowInput = "Async JavaScript body. Call listed tools with await tools[name](input). Return one JSON-serializable value.";

export function workflowDescription(directTasks: boolean, discovery = false) {
  return [
    "Run a foreground JavaScript calculation or combine listed tool calls. Await every call, use Promise.all for independent work and return one JSON value. No network, filesystem, timers or imports.",
    ...(directTasks ? ["Call specialist agents directly outside workflow to start or continue their tasks."] : []),
    ...(discovery ? ["Find deferred tools with await search({ query })."] : []),
  ].join(" ");
}

export const workflowGuide = "Use direct tools for simple lookups. Workflow can combine calls and filter large results. Return selected fields and evidence links. Check completed operations before retrying.";
