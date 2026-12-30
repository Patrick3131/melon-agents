import { createHash } from "node:crypto";
import { join } from "node:path";
import type { Installation } from "@melon/agent-runtime/host";
import { databases } from "@melon/agent-runtime/workspace-sqlite";
import { storage } from "../config";

// The installation owns this mapping. Neither SQL nor tool inputs select a filesystem path.
export function databaseScope(agent: string, shared: Installation["sharedWorkspace"]) {
  if (!shared || shared.document || shared.databaseScope === false) return;
  const identity = shared.databaseScope
    ? ["team", shared.databaseScope] : ["agent", agent, shared.audience];
  return createHash("sha256").update(JSON.stringify(identity)).digest("hex");
}

export function workspaceDatabases(key: string) {
  if (!/^[a-f0-9]{64}$/.test(key)) throw Error("Invalid database scope");
  return databases(join(storage.directory, "workspace-databases", storage.postgres ? "postgres" : "local", key));
}
