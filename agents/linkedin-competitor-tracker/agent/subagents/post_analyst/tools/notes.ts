import { defineDynamic, defineTool } from "eve/tools";
import { remember as rememberSpec } from "../../../lib/capabilities";
import { access } from "../../../lib/access";

const remember = defineTool({
  ...rememberSpec,
  async execute({ url, revision, analysis }, ctx) {
    const grant = access(ctx.session);
    if (!ctx.session.parent || !grant || grant.digest) throw Error("Access denied");
    return { saved: await grant.db.interpret(url, revision, analysis) };
  },
});
export default defineDynamic((ctx) => {
  const grant = access(ctx.session);
  return grant && !grant.digest && ctx.session.parent ? { remember } : null;
});
