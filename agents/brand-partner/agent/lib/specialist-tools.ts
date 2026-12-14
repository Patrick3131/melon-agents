import { defineTool, defineDynamic } from "eve/tools";
import { research, toolsFor } from "./research";
import { readStudy, source, type Role } from "../../contracts";
import partner from "../extension";

export function specialistTools(role: Role) {
  return defineDynamic((ctx) => {
    const parent = ctx.session.parent;
    if (!parent || !ctx.turn) return null;
    // Only the coordinator writes the opening message. Later tool results and
    // model responses cannot choose a different assignment or permission scope.
    const text = ctx.turn.input.find((part) => part.kind === "text")?.text ?? "";
    const header = readStudy(text);
    if (!header) return null;
    const { assignment: id, groups } = header;
    const available = toolsFor(role, groups);
    return Object.fromEntries(
      available.map((tool) => [
        tool.name,
        defineTool({
          description: tool.description,
          inputSchema: tool.inputSchema,
          async execute(args: Record<string, unknown>, context) {
            const { workspaceGrant, sql, saveEvent } = partner.config;
            const run = context.session.auth.current?.attributes.partnerRun;
            const active = async () => !context.abortSignal.aborted && !!(await workspaceGrant(context.session));
            if (!(await active())) throw Error("Inactive case");
            const call = id + "/" + context.callId;
            const [prior] = await sql("SELECT packet FROM partner_evidence WHERE id=$1 AND expires>$2", [
              call,
              Date.now(),
            ]);
            if (prior) {
              if (!(await active())) throw Error("Inactive case");
              return JSON.parse(String(prior.packet));
            }
            if (typeof run === "string")
              await saveEvent(run, {
                id: call + "/start",
                parent: role,
                title: "Using " + tool.name,
                data: { kind: "tool-start", tool: tool.name, callId: context.callId },
              });
            // Use this assignment's tool output and the coordinator's scoped follow-up evidence.
            // User messages and tool arguments cannot supply a verification source.
            const evidence = tool.requiresEvidence ? [
              ...(header.previous ?? []),
              ...(await sql("SELECT packet FROM partner_evidence WHERE id LIKE $1 AND expires>$2", [
                id + "/%", Date.now(),
              ])).flatMap(row => source.array().parse(JSON.parse(String(row.packet)).sources)),
            ] : undefined;
            const result = await research(
              role,
              tool,
              args,
              AbortSignal.any([context.abortSignal, AbortSignal.timeout(90000)]),
              evidence,
              context.session.id,
            );
            if (!(await active())) throw Error("Inactive case");
            await sql(
              "INSERT INTO partner_evidence(id,expires,packet) VALUES ($1,$2,$3) ON CONFLICT(id) DO NOTHING",
              [call, Date.now() + 86400000, JSON.stringify(result)],
            );
            if (typeof run === "string")
              await saveEvent(run, {
                id: call + "/end",
                parent: role,
                title: tool.name + " · " + result.sources.length + " sources",
                data: {
                  kind: "tool-end",
                  tool: tool.name,
                  callId: context.callId,
                  status: "completed",
                  resultPreview: result.gaps,
                },
              });
            return result;
          },
        }),
      ]),
    );
  });
}
