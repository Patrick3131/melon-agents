import { sandboxTools } from "@melon/agent-runtime/sandbox-tools";
import { defineDynamic } from "eve/tools";
import { coordinatorAccess } from "../lib/access";

export default defineDynamic(({ session }) => coordinatorAccess(session) ? sandboxTools : null);
