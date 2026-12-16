import { defineDynamic, defineTool } from "eve/tools";
import { analystAccess } from "../../../lib/access";
import { remember as rememberSpec } from "../../../lib/capabilities";

const remember = defineTool({
  ...rememberSpec,
  async execute({ url, revision, analysis }, ctx) {
    const grant = analystAccess(ctx.session);
    if (!grant) throw Error("Access denied");
    return { saved: await grant.db.interpret(url, revision, analysis) };
  },
});

// Returning a named map preserves the extension prefix for subagent tools.
export default defineDynamic(({ session }) => analystAccess(session) ? { remember } : null);
