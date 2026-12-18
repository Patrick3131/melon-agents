import { defineDynamic, defineTool } from "eve/tools";
import { analystAccess } from "../../../lib/access";
import { analystFocus } from "../../../lib/capabilities";

const focus = defineTool({
  ...analystFocus,
  async execute(_, ctx) {
    const analyst = analystAccess(ctx.session);
    if (!analyst) throw Error("Access denied");
    return analyst.readFocus(ctx.session);
  },
});
export default defineDynamic(({ session }) => (analystAccess(session) ? { focus } : null));
