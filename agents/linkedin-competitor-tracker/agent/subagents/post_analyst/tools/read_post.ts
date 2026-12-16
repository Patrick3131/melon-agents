import { defineDynamic, defineTool } from "eve/tools";
import { analystAccess } from "../../../lib/access";
import { readPost } from "../../../lib/capabilities";

const read_post = defineTool({
  ...readPost,
  async execute({ url }, ctx) {
    const grant = analystAccess(ctx.session);
    if (!grant) throw Error("Access denied");
    return grant.db.readPost(url);
  },
});

// Returning a named map preserves the extension prefix for subagent tools.
export default defineDynamic(({ session }) => analystAccess(session) ? { read_post } : null);
