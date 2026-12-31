import {createHash,randomUUID} from "node:crypto";
import {relative} from "node:path";
import {storage} from "../config";
import {sql} from "../store";

export type Origin = {conversation:string;turn:string;folder:string};
const fields = (origin?:Origin) => [origin?.conversation ?? "",origin?.turn ?? "",origin?.folder ?? ""];
type FileState = {body:string; revision:string; saved:string};
const hash = (value:string) => createHash("sha256").update(value).digest("hex");
export const scopeFor=(root:string)=>hash(JSON.stringify([storage.postgres,relative(storage.directory,root)]));
const newest="ORDER BY position DESC LIMIT 1";
const confirm=(event:string)=>sql("UPDATE melon_file_edits SET pending=0 WHERE event=$1",[event]);

// All operations run under the root lock. Resolve interrupted moves before
// reusing either path. A failed publish must never appear in history.
export async function settle(root:string,read:(path:string)=>Promise<string|null>) {
  const pending=await sql("SELECT event,path,digest,kind FROM melon_file_edits WHERE scope=$1 AND pending=1",[scopeFor(root)]);
  for (const row of pending) {
    const actual=await read(String(row.path));
    if (row.kind==="trash" ? actual===null : actual===row.digest) await confirm(String(row.event));
    else await sql("DELETE FROM melon_file_edits WHERE event=$1",[String(row.event)]);
  }
}

export async function trash(root:string,offset:number) {
  return sql(`SELECT asset,path,saved FROM melon_file_edits e WHERE scope=$1 AND kind='trash'
    AND NOT EXISTS (SELECT 1 FROM melon_file_edits n WHERE n.scope=e.scope AND n.asset=e.asset AND n.position>e.position)
    ORDER BY position DESC LIMIT 51 OFFSET $2`,[scopeFor(root),offset]);
}

export async function locate(root:string,asset:string) {
  const [row]=await sql("SELECT path,kind,digest FROM melon_file_edits WHERE scope=$1 AND asset=$2 "+newest,[scopeFor(root),asset]);
  if (!row) return;
  if (row.kind==="trash") return {deleted:true,path:String(row.path)};
  const [head]=await sql("SELECT asset FROM melon_file_edits WHERE scope=$1 AND path=$2 "+newest,[scopeFor(root),String(row.path)]);
  if (head?.asset===asset) return {deleted:false,path:String(row.path)};
}

export async function alias(root:string,path:string) {
  const rows=await sql("SELECT DISTINCT asset FROM melon_file_edits WHERE scope=$1 AND path=$2 LIMIT 2",[scopeFor(root),path]);
  if (rows.length!==1) return;
  const target=await locate(root,String(rows[0]!.asset));
  return target && !target.deleted && target.path!==path ? target.path : undefined;
}

export async function deletedFile(root:string,asset:string) {
  const [row]=await sql("SELECT kind,body,digest FROM melon_file_edits WHERE scope=$1 AND asset=$2 "+newest,[scopeFor(root),asset]);
  if (row?.kind==="trash" && hash(String(row.body))===row.digest) return String(row.body);
}

export async function timeline(root:string,path:string,current:FileState|null) {
  const scope=scopeFor(root);
  const [last]=await sql("SELECT event,digest,asset,pending,kind FROM melon_file_edits WHERE scope=$1 AND path=$2 "+newest,[scope,path]);
  if (last?.pending) {
    if (last.kind==="trash" ? !current : last.digest===current?.revision) await confirm(String(last.event));
    else await sql("DELETE FROM melon_file_edits WHERE event=$1",[String(last.event)]);
    return timeline(root,path,current);
  }
  const existing=current && last && last.kind!=="trash" && (await locate(root,String(last.asset)))?.path===path;
  const asset=existing ? String(last!.asset) : randomUUID();
  async function record(file:FileState,author:string,pending:number,kind="edit",target=path,id=asset,origin?:Origin) {
    const event=randomUUID();
    await sql(`INSERT INTO melon_file_edits(event,scope,asset,path,author,saved,digest,body,pending,kind,conversation,source_turn,source_folder)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,NULLIF($11,''),NULLIF($12,''),NULLIF($13,''))`,[event,scope,id,target,author,file.saved,file.revision,file.body,pending,kind,...fields(origin)]);
    return event;
  }
  if (current && (!existing || current.revision!==last?.digest)) await record(current,"Unknown",0);
  return {
    asset,
    async observed(file: FileState | null, author: string, origin?:Origin) {
      if (file) return record(file,author,0,"edit",path,asset,origin);
      // The old body is already in the timeline. Copy it within the database
      // so large shell batches only keep paths and digests in memory.
      await sql(`INSERT INTO melon_file_edits(event,scope,asset,path,author,saved,digest,body,pending,kind,conversation,source_turn,source_folder)
        SELECT $1,scope,asset,path,$2,$3,digest,body,0,'trash',NULLIF($7,''),NULLIF($8,''),NULLIF($9,'') FROM melon_file_edits
        WHERE scope=$4 AND asset=$5 AND path=$6 AND pending=0 ORDER BY position DESC LIMIT 1`,
        [randomUUID(),author,new Date().toISOString(),scope,asset,path,...fields(origin)]);
    },
    async replace(body:string,author:string,publish:()=>Promise<void>,kind="edit",target=path,id=asset,origin?:Origin) {
      const event=await record({body,revision:hash(body),saved:new Date().toISOString()},author,1,kind,target,id,origin);
      await publish();
      await confirm(event);
    },
    async list(offset:number) {
      return sql(`SELECT event,author,saved,digest,path,kind,conversation,source_turn FROM melon_file_edits
        WHERE scope=$1 AND asset=$2 AND pending=0 ORDER BY position DESC LIMIT 51 OFFSET $3`,[scope,asset,offset]);
    },
    async previous(event:string) {
      const [row]=await sql("SELECT body,digest FROM melon_file_edits WHERE scope=$1 AND asset=$2 AND event=$3 AND pending=0",[scope,asset,event]);
      return row && hash(String(row.body))===row.digest ? {body:String(row.body)} : null;
    },
  };
}

// A script has one current owner and no saved source or revision history.
export const scriptPath=(path:string)=>/\.(sh|bash|js|mjs|cjs|py)$/i.test(path);
export async function scriptAuthor(root:string,path:string,revision:string,author?:string,origin?:Origin) {
  const scope=scopeFor(root);
  if (author) {
    if (!revision) await sql("DELETE FROM melon_script_authors WHERE scope=$1 AND path=$2",[scope,path]);
    else await sql(`INSERT INTO melon_script_authors(scope,path,digest,author,conversation,source_turn,source_folder)
      VALUES ($1,$2,$3,$4,NULLIF($5,''),NULLIF($6,''),NULLIF($7,''))
      ON CONFLICT(scope,path) DO UPDATE SET digest=excluded.digest,author=excluded.author,
        conversation=excluded.conversation,source_turn=excluded.source_turn,source_folder=excluded.source_folder`,
        [scope,path,revision,author,...fields(origin)]);
    return author;
  }
  const row=await scriptDetails(root,path,revision);
  return row ? String(row.author) : undefined;
}
export async function scriptDetails(root:string,path:string,revision:string) {
  const [row]=await sql("SELECT author,conversation,source_turn FROM melon_script_authors WHERE scope=$1 AND path=$2 AND digest=$3",[scopeFor(root),path,revision]);
  return row;
}
