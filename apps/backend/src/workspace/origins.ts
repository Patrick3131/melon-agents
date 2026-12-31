import { workspaceFolders, type Installation } from "@melon/agent-runtime/host";
import { visibleChannel } from "../conversations";
import { sql } from "../store";
import { documents, DocumentError } from "./documents";
import { explorerInstallation } from "./explorer";
import { collections } from "./knowledge";
import { databaseScope } from "./databases";
import { locate, scopeFor } from "./timeline";

type Row = Record<string,unknown>;

// Share authorization only within one response. History never exposes raw
// session identifiers or links to a removed or inaccessible conversation.
export function fileSources(request:Request) {
  const checks = new Map<string,Promise<boolean>>();
  async function check(id:string) {
    const [row] = await sql("SELECT * FROM melon_channel_sessions WHERE id=$1",[id]);
    return !!row && !!await visibleChannel(request,row);
  }
  return async ({conversation,source_turn,...edit}:Row) => {
    if (!conversation) return edit;
    const id = String(conversation);
    if (!checks.has(id)) checks.set(id,check(id).catch(()=>false));
    return {...edit,source:await checks.get(id) ? {conversationId:id,turnId:source_turn || undefined} : null};
  };
}

export async function conversationFiles(request:Request,installation:Installation,id:string,offset:number) {
  const entry = explorerInstallation(installation);
  const agent = entry.agent.definition.id;
  const [chat] = await sql("SELECT * FROM melon_channel_sessions WHERE id=$1 AND agent=$2",[id,agent]);
  if (!chat || !await visibleChannel(request,chat)) throw new DocumentError(404);
  const shared = entry.sharedWorkspace;
  if (!shared) return {files:[]};
  const scope = databaseScope(agent,shared);
  // One entry per asset. A script belongs only to its most recent writer.
  const rows = await sql(`SELECT scope,source_folder,path,asset,digest FROM melon_file_edits e
    WHERE conversation=$1 AND pending=0 AND NOT EXISTS (
      SELECT 1 FROM melon_file_edits n WHERE n.scope=e.scope AND n.asset=e.asset
      AND n.conversation=e.conversation AND n.pending=0 AND n.position>e.position)
    UNION ALL SELECT scope,source_folder,path,NULL,digest FROM melon_script_authors
    WHERE conversation=$1
    UNION ALL SELECT DISTINCT scope,':database',name,NULL,NULL FROM melon_database_changes
    WHERE conversation=$1 AND scope=$3
    ORDER BY source_folder,path,asset LIMIT 51 OFFSET $2`,[id,offset,scope ?? ""]);
  const folders = workspaceFolders(entry,"local");
  const sources = shared.knowledge?.filter(source=>!source.document &&
    rows.some(row=>row.source_folder===source.id) && folders.some(f=>f.folder===source.id && !f.singleFile));
  const open = () => collections(sources,{kind:"dashboard",mode:"local"});
  const grants = await open();
  const files = [];
  for (const row of rows.slice(0,50)) {
    request.signal.throwIfAborted();
    if (row.source_folder===":database" && row.scope===scope) {
      files.push({view:"database",database:row.path,label:"Tables",path:row.path+".sqlite",unavailable:false});
      continue;
    }
    const grant = grants.find(g=>g.id===row.source_folder);
    if (!grant?.root || !grant.writable || scopeFor(grant.root)!==row.scope) continue;
    const resource = folders.find(item=>item.folder===grant.id && !item.singleFile)!;
    const path = String(row.path);
    const asset = row.asset ? String(row.asset) : undefined;
    const current = asset ? await locate(grant.root,asset) : undefined;
    if (!asset) {
      const store = documents(async()=>({agent,audience:shared.audience,author:"dashboard",writable:false,collectionRoot:grant.root}));
      const script = await store.read(path).catch(()=>undefined);
      if (script?.revision!==row.digest) continue;
    }
    files.push({view:resource.id,label:grant.label,path:current?.path ?? path,asset,
      unavailable:asset ? !current || current.deleted : false});
  }
  const fresh = await open();
  if (!await visibleChannel(request,chat) || grants.some(g=>!fresh.some(f=>f.id===g.id &&
      f.writable===g.writable && f.root===g.root))) throw new DocumentError(403);
  return {files,next:rows.length>50 ? offset+50 : undefined};
}
