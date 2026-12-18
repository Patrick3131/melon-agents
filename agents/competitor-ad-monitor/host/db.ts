import type { Query } from "@melon/agent-runtime/host";
import { store } from "../agent/lib/store";
import { adwatchConfig } from "../config";
export function installationDB(sql: Query) {
  return store(sql, "adwatch:" + (adwatchConfig().team || "local"));
}
