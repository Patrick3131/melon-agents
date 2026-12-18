import { defineDynamic, defineTool } from "eve/tools";
import { analystAccess } from "../../../lib/access";
import { capabilities } from "../../../lib/capabilities";

const ad_library = defineTool({
  ...capabilities.ad_library,
  async execute(input, ctx) {
    const analyst = analystAccess(ctx.session);
    if (!analyst) throw Error("Access denied");
    return analyst.explore(ctx.session, input, ctx.abortSignal);
  },
});
export default defineDynamic(({ session }) => (analystAccess(session) ? { ad_library } : null));
