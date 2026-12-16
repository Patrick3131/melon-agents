import { partnerSession } from "../lib/access";
import partner from "../extension";
import { defineDynamic, defineTool } from "eve/tools";
import { importedProfiles, readerTools } from "../lib/roster";
const action = defineTool({
  ...readerTools.roster,
  async execute({ list, brand }, ctx) {
    const scope = partner.config.rosterScope(ctx.session.auth.current);
    return importedProfiles(scope, list, brand);
  },
});

export default defineDynamic((ctx) => {
  if (!partnerSession(ctx.session) || ctx.session.auth.current?.authenticator !== "slack-webhook") return null;
  const scope = partner.config.rosterScope(ctx.session.auth.current);
  return scope.lists.length ? { roster: action } : null;
});
