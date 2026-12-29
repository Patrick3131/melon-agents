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

export default defineDynamic(({ session }) => analystAccess(session) ? { read_post } : null);
