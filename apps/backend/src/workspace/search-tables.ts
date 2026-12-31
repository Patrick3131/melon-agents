import { lstat } from "node:fs/promises";
import { isAbsolute } from "node:path";
import type { Installation } from "@melon/agent-runtime/host";
import { z } from "zod";
import { operator } from "../operator";
import { databaseScope, workspaceDatabases } from "./databases";
import { DocumentError } from "./documents";

type Hit = { agent:string; database:string; label:string; table?:string; title?:string; field?:string };
type Schema = { name:string; title?:string; columns:readonly string[] };
type Source = { hit:Hit; allowed:()=>boolean; read:()=>Promise<Schema[]> };

// Search published field names for connected data. Never copy a live application
// database or run a row query while the operator types in the finder.
export async function searchTables(request:Request, entries:readonly Installation[]) {
  const authorize = () => {
    request.signal.throwIfAborted();
    if (operator(request) !== "local") throw new DocumentError(403);
  };
  authorize();
  const params = new URL(request.url).searchParams;
  const team = params.get("team");
  const term = z.string().trim().min(2).max(180).parse(params.get("search"));
  const query = term.toLowerCase();
  const rows = params.get("rows")==="1";
  const [offset,skip] = z.string().regex(/^\d{1,8}:\d{1,8}$/).parse(params.get("cursor") ?? "0:0").split(":").map(Number);
  const seen = new Set<string>();
  const sources:Source[] = [];
  const unavailable:string[] = [];
  for (const {agent:{definition},sharedWorkspace:shared} of [...entries].sort((a,b)=>a.agent.definition.id.localeCompare(b.agent.definition.id))) {
    const agent = definition.id;
    if (!shared || (team && !definition.groups?.includes(team))) continue;
    const scope = databaseScope(agent,shared);
    if (!scope) continue;
    for (const item of shared.attachedDatabases ?? []) {
      const allowed = () => !!shared.knowledge?.some(folder => folder.id===item.folder && folder.access({kind:"dashboard",mode:"local"}));
      const key = JSON.stringify([scope,item.folder,item.id]);
      if (seen.has(key) || !allowed()) continue;
      // A new installation can publish its schema before the first record exists.
      try {
        const path = item.source();
        if (!path || !isAbsolute(path) || !(await lstat(path)).isFile()) continue;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") unavailable.push(item.label);
        continue;
      }
      seen.add(key);
      sources.push({hit:{agent,database:"@"+item.id,label:item.label},allowed,
        read:async()=>{
          const names = rows ? await workspaceDatabases(scope,shared,item.id).findRows(item.id,term,request.signal)
            : Object.keys(item.fields);
          return names.map(name=>({name,columns:item.fields[name],title:item.tables?.find(table=>table.name===name)?.label}));
        }});
    }
    if (seen.has(scope)) continue;
    seen.add(scope);
    const db = workspaceDatabases(scope);
    try {
      const list = await db.run({action:"list"},false,request.signal);
      if (!("databases" in list)) continue;
      for (const database of list.databases) {
        sources.push({hit:{agent,database,label:database+".sqlite"},
          allowed:()=>databaseScope(agent,shared)===scope,
          read:async()=>{
            if (rows) return (await db.findRows(database,term,request.signal)).map(name=>({name,columns:[]}));
            const result = await db.run({action:"schema",name:database},false,request.signal);
            if (!("objects" in result)) return [];
            return (result.objects ?? []).filter(o=>o.type==="table" || o.type==="view")
              .map(o=>({name:o.name,columns:(o.columns ?? []).filter(c=>c.hidden!==1).map(c=>c.name)}));
          }});
      }
    } catch { authorize(); unavailable.push(definition.name); }
  }
  // Bound both the number of isolated SQLite reads and the returned matches.
  const page = sources.slice(offset,offset+4);
  const matches = (name:string) => name.toLowerCase().includes(query);
  const tables:Hit[] = [];
  let next:string | undefined;
  for (const [i,source] of page.entries()) {
    authorize();
    const {hit} = source;
    const hits:Hit[] = [];
    if (!rows && (matches(hit.label) || matches(hit.database))) hits.push(hit);
    try {
      for (const {name,title,columns} of await source.read()) {
        const field = rows ? undefined : columns.find(matches);
        if (rows || field || matches(name) || (title && matches(title)))
          hits.push({...hit,table:name,title:title ?? name,field});
      }
    } catch { authorize(); unavailable.push(hit.label); }
    const start = i===0 ? skip : 0;
    const end = start+50-tables.length;
    tables.push(...hits.slice(start,end));
    if (end < hits.length) { next = (offset+i)+":"+end; break; }
    if (offset+i+1 < sources.length) next = (offset+i+1)+":0";
    else next = undefined;
    if (tables.length===50) break;
  }
  authorize();
  if (page.some(s=>!s.allowed())) throw new DocumentError(403);
  return {tables,unavailable,next};
}
