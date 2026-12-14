import partner from "../extension";
import { defineDynamic, defineTool } from "eve/tools";
import { roster, readerTools } from "../lib/roster";
const action = defineTool({
  ...readerTools.roster,
  async execute({ list }, ctx) {
    const scope = partner.config.rosterScope(ctx.session.auth.current);
    return { lists: scope.lists, profiles: roster(scope, list) };
  },
});

export default defineDynamic((ctx) => {
  if (ctx.session.auth.current?.authenticator !== "slack-webhook") return null;
  const scope = partner.config.rosterScope(ctx.session.auth.current);
  return scope.lists.length ? { roster: action } : null;
});
