// Keep agent typechecks independent of other installed packages. The deployment
// checks its concrete registry separately.
import type { Installation, Query } from "@melon/agent-runtime/host";
export function install(query: Query): Installation[];
