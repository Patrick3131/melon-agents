import { defineTool, type ToolContext } from "eve/tools";
import { z } from "zod";
import { agentDatabaseInput } from "../workspace/sqlite/index";

export const databaseDescriptor = {
  description: "Manage workspace SQLite data. List databases, create a named database, inspect schema or query rows. Use write with the current revision and an array of SQL statements for one atomic change. Bind values using ? parameters. List includes recoverable deleted databases. History lists snapshots. Inspect a snapshot with schema and its snapshot hash, then restore with that hash and the current revision (null for a deleted database). Use a short lowercase name without an extension. To keep it beside an investigation, prefix the name with the knowledge folder ID and subdirectory, e.g. research/Investigations/2027/01/topic/scores. Reuse that full name for subsequent calls. To save all matching rows, use export with name, current revision, SELECT sql, optional params, format (prefer csv, also json or xlsx) and a new path such as /workspace/knowledge/research/Investigations/2027/01/topic/scores.csv or /workspace/documents/scores.csv. Match the extension to the format. Existing files are never overwritten.",
  inputSchema: z.strictObject({ request: agentDatabaseInput }),
};

export function databaseTool(run: (request: z.infer<typeof agentDatabaseInput>, context: ToolContext) => Promise<unknown>) {
  return defineTool({
    ...databaseDescriptor,
    execute: ({ request }, context) => run(request, context),
  });
}
