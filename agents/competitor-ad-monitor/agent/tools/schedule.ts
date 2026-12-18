import { defineDynamic } from "eve/tools";
import { agentScheduleTool } from "@melon/agent-runtime/schedule-tool";
import { access } from "../lib/access";
import { capabilities } from "../lib/capabilities";
const schedule = agentScheduleTool(capabilities.schedule, (session) => {
  const host = access(session, true);
  if (!host) throw Error("Access denied");
  return { check: (input) => host.schedule(session, input) };
});
export default defineDynamic(({ session }) => (access(session, true) ? schedule : null));
