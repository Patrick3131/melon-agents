import { createHash } from "node:crypto";
import { isAbsolute, join } from "node:path";
import type { Installation } from "@melon/agent-runtime/host";
import { databases } from "@melon/agent-runtime/workspace-sqlite";
import { DocumentError } from "./documents";
import { storage } from "../config";

// The installation owns this mapping. Neither SQL nor tool inputs select a filesystem path.
export function databaseScope(agent: string, shared: Installation["sharedWorkspace"]) {
  if (!shared || shared.document || shared.databaseScope === false) return;
  const identity = shared.databaseScope
    ? ["team", shared.databaseScope] : ["agent", agent, shared.audience];
  return createHash("sha256").update(JSON.stringify(identity)).digest("hex");
}

export function workspaceDatabases(key: string, shared?: Installation["sharedWorkspace"], attached?: string | null) {
  if (!/^[a-f0-9]{64}$/.test(key)) throw Error("Invalid database scope");
  const root = join(storage.directory, "workspace-databases", storage.postgres ? "postgres" : "local", key);
  if (attached == null) return databases(root);
  const item = shared?.attachedDatabases?.find(item => item.id === attached);
  if (!item || !shared?.knowledge?.find(folder => folder.id === item.folder)?.access({kind:"dashboard",mode:"local"}))
    throw new DocumentError(403);
  const source = item.source();
  if (!source || !isAbsolute(source)) throw new DocumentError(404);
  return databases(root, { source, fields: item.fields });
}
