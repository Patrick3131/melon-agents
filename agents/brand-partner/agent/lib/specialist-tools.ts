import { partnerSession } from "./access";
import { createHash } from "node:crypto";
import { defineTool, defineDynamic, offloadContent } from "eve/tools";
import { recordedResearch, research, researchOutput, transcriptOutput, researchScope } from "./research";
import type { Role } from "../../contracts";
import partner from "../extension";

// Reserve a charge or explicitly limited ad sample before IO, including parallel calls.
async function reserve(key: string) {
  const { sql } = partner.config;
  await sql("CREATE TABLE IF NOT EXISTS partner_limits (id TEXT PRIMARY KEY, expires BIGINT NOT NULL)");
  await sql("DELETE FROM partner_limits WHERE expires <= $1", [Date.now()]);
  return (await sql(
    "INSERT INTO partner_limits(id,expires) VALUES ($1,$2) ON CONFLICT(id) DO NOTHING RETURNING id",
    [createHash("sha256").update(key).digest("hex"), Date.now() + 86400000],
  )).length > 0;
}

export function specialistTools(role: Role) {
  return defineDynamic((ctx) => {
    if (!partnerSession(ctx.session) || !ctx.session.parent || !ctx.turn) return null;
    const conversation = ctx.session.parent.sessionId;
    const turn = ctx.turn;
    const { tools, singleAd } = researchScope(role, turn);
    return Object.fromEntries(tools.map(tool => [
      tool.name,
      defineTool({
        description: tool.description,
        inputSchema: tool.inputSchema,
        outputSchema: tool.name === "youtube_transcript" ? transcriptOutput : researchOutput,
        toModelOutput: offloadContent(),
        async execute(args: Record<string, unknown>, context) {
          const { workspaceGrant } = partner.config;
          const active = async () => !context.abortSignal.aborted &&
            (await workspaceGrant(context.session))?.agent === "brand-partner";
          if (!(await active())) throw Error("Inactive case");
          const id = context.session.id;
          if (singleAd && tool.group === "ads" && !await reserve(id + "/" + turn.id + "/ads"))
            return { sources: [], gaps: ["One ad sample requested. Use the existing results."] };
          const evidence = tool.requiresEvidence
            ? recordedResearch(ctx.view, tools.filter(t => !t.requiresEvidence)).flatMap(r => r.sources)
            : undefined;
          const result = await research(role, tool, args,
            AbortSignal.any([context.abortSignal, AbortSignal.timeout(90000)]),
            evidence, id,
            key => reserve(JSON.stringify([conversation, tool.name, key])),
          );
          if (!(await active())) throw Error("Inactive case");
          return result;
        },
      }),
    ]));
  });
}
