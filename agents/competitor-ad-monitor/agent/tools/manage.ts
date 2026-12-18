import { defineDynamic, defineTool } from "eve/tools";
import { access } from "../lib/access";
import { capabilities } from "../lib/capabilities";

const tool = defineTool({
  ...capabilities.manage,
  async execute(input, ctx) {
    const host = access(ctx.session, true);
    if (!host) throw Error("Access denied");
    return host.manage(ctx.session, input, ctx.abortSignal);
  },
});
export default defineDynamic(({ session }) => (access(session, true) ? tool : null));
