import { defineDynamic, defineTool } from "eve/tools";
import { access } from "../lib/access";
import { capabilities } from "../lib/capabilities";

const tool = defineTool({
  ...capabilities.focus,
  async execute(input, ctx) {
    const host = access(ctx.session);
    if (!host) throw Error("Access denied");
    return host.focus(ctx.session, input.body, input.revision);
  },
});
export default defineDynamic(({ session }) => (access(session) ? tool : null));
