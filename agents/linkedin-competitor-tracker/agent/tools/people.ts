import { defineDynamic, defineTool } from "eve/tools";
import { monitoring, withoutTiming } from "../lib/monitoring";
import { access } from "../lib/access";
import { audience } from "../lib/capabilities";

const people = defineTool({
  ...audience.people,
  async execute(input, ctx) {
    const grant = access(ctx.session);
    if (!grant) throw Error("Access denied");
    const snapshot = await grant.db.status();
    const { profiles, focus, focusRevision, issues } = snapshot;
    const summary = { profiles, focus, focusRevision, monitoring: monitoring(snapshot, grant) };
    if (input.statusOnly && !grant.digest) return { ...summary, issues };
    const report = await grant.db.report({ ...input, run: grant.digest ?? input.run });
    return { ...withoutTiming(report), ...summary };
  },
});

export default defineDynamic(({ session }) => access(session) ? people : null);
