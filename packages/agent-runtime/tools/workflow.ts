import { workflow } from "eve/tools/workflow";
export default workflow({ mode: "execute", tools: true });

export const workflowGuide = `Use workflow (Code Mode) to run standalone JavaScript, even for one calculation. No tool calls are required. Prefer it for dates, parsing, filtering, comparison and deduplication. A complete workflow for converting a hexadecimal Unix timestamp to UTC can be as short as \`return new Date(parseInt("65a00000", 16) * 1000).toISOString()\`. Use Bash primarily for filesystem operations and available shell utilities. Python and Node.js executables may be unavailable.

Use direct tools for simple lookups. For repeated or parallel calls in workflow, use await tools.toolName(args) with the exact exposed name. Use search() to discover tools. Await every started call and return only relevant results. Respect permissions and rate limits. Check completed operations before retrying a partial failure.`;
