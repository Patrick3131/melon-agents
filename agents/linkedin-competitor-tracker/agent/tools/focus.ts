import { defineDynamic, defineTool } from "eve/tools";
import { coordinatorAccess } from "../lib/access";
import { audience } from "../lib/capabilities";

const focus = defineTool({
  ...audience.focus,
  async execute({ body, revision }, ctx) {
    const grant = coordinatorAccess(ctx.session);
    if (!grant) throw Error("Access denied");
    return grant.focus.update(body, revision);
  },
});

export default defineDynamic(({ session }) => coordinatorAccess(session) ? focus : null);
