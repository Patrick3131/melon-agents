import { randomUUID } from "node:crypto";
import type { ToolContext } from "eve/tools";
import type { Analyst, Session } from "../extension";
import type { Results } from "./capabilities";

type Resolve = (
  session: Session,
  interactive?: boolean,
) => Pick<Analyst, "results" | "exportRuns"> | undefined;

export function readResults(resolve: Resolve) {
  return async (input: Results, ctx: ToolContext) => {
    const host = resolve(ctx.session, input.section === "export");
    if (!host) throw Error("Access denied");
    if (input.section !== "export") return host.results(ctx.session, input);
    const { body, ...stats } = await host.exportRuns(ctx.session, input);
    const sandbox = await ctx.getSandbox();
    const path = sandbox.resolvePath("ads-" + randomUUID() + ".jsonl");
    if (!resolve(ctx.session, true)) throw Error("Access denied");
    await sandbox.writeTextFile({ path, content: body, signal: ctx.abortSignal });
    return { path, ...stats };
  };
}
