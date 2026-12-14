import partner from "../extension";
import { defineDynamic, defineTool } from "eve/tools";
import { always } from "eve/tools/approval";
import {
  updateProfile,
  privateContext,
  editorTools,
} from "../lib/roster";
const action = defineTool({
  ...editorTools.save_creator,
  approval: always(),
  async execute(change, ctx) {
    return updateProfile(partner.config.rosterScope(ctx.session.auth.current), change);
  },
});

const context = defineTool({
  ...editorTools.private_context,
  async execute({ creator, domain }, ctx) {
    return privateContext(
      partner.config.rosterScope(ctx.session.auth.current),
      creator,
      domain,
    );
  },
});
export default defineDynamic((ctx) => {
  if (ctx.session.auth.current?.authenticator !== "slack-webhook") return null;
  const scope = partner.config.rosterScope(ctx.session.auth.current);
  return scope.lists.length && scope.editor
    ? { save_creator: action, private_context: context }
    : null;
});
