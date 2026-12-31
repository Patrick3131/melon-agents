import { defineDynamic } from "eve/tools";
import { sandboxTools } from "@melon/agent-runtime/sandbox-tools";
import { operator } from "../lib/access";

// Eve's session filesystem only. No document or team mount.
export default defineDynamic(({ session }) => operator(session) ? { bash: sandboxTools.bash } : null);
