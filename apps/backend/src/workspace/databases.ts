import { createHash } from "node:crypto";
import { isAbsolute, join } from "node:path";
import type { Installation } from "@melon/agent-runtime/host";
import { databases } from "@melon/agent-runtime/workspace-sqlite";
import { DocumentError } from "./documents";
import { sql } from "../store";
import { storage } from "../config";

// The installation owns this mapping. Neither SQL nor tool inputs select a filesystem path.
export function databaseScope(agent: string, shared: Installation["sharedWorkspace"]) {
  if (!shared || shared.document || shared.databaseScope === false) return;
  const team = shared.teamFiles?.id ?? shared.databaseScope;
  const identity = team
    ? ["team", team] : ["agent", agent, shared.audience];
  return createHash("sha256").update(JSON.stringify(identity)).digest("hex");
}

export function workspaceDatabases(key: string, shared?: Installation["sharedWorkspace"], attached?: string | null,
  editor?: {author:string;source:(folder:string)=>Promise<{conversation:string;turn:string}|undefined>}) {
  if (!/^[a-f0-9]{64}$/.test(key)) throw Error("Invalid database scope");
  const root = join(storage.directory, "workspace-databases", storage.postgres ? "postgres" : "local", key);
  if (attached == null) return databases(root,undefined,async ({action,name,revision})=>{
    const origin=await editor?.source("database");
    await sql(`INSERT INTO melon_database_changes(scope,name,action,revision,author,saved,conversation,source_turn)
      VALUES ($1,$2,$3,NULLIF($4,''),$5,$6,NULLIF($7,''),NULLIF($8,''))`,
      [key,name,action,revision ?? "",editor?.author ?? "dashboard",new Date().toISOString(),
        origin?.conversation ?? "",origin?.turn ?? ""]);
  });
  const item = shared?.attachedDatabases?.find(item => item.id === attached);
  if (!item || !shared?.knowledge?.find(folder => folder.id === item.folder)?.access({kind:"dashboard",mode:"local"}))
    throw new DocumentError(403);
  const source = item.source();
  if (!source || !isAbsolute(source)) throw new DocumentError(404);
  return databases(root, { source, fields: item.fields });
}
