import {createHash,randomUUID} from "node:crypto";
import {relative} from "node:path";
import {storage} from "../config";
import {sql} from "../store";

type FileState = {body:string; revision:string; saved:string};
const hash = (value:string) => createHash("sha256").update(value).digest("hex");

// Only call under the document root lock. Files remain authoritative. A failed
// replacement must never appear as an edit, even after a process restart.
export async function timeline(root:string,path:string,current:FileState|null) {
  const scope=hash(JSON.stringify([storage.postgres,relative(storage.directory,root)]));
  const [last]=await sql("SELECT event,digest,asset,pending FROM melon_file_edits WHERE scope=$1 AND path=$2 ORDER BY position DESC LIMIT 1",[scope,path]);
  if (last?.pending) {
    await sql(last.digest===current?.revision ?
      "UPDATE melon_file_edits SET pending=0 WHERE event=$1" :
      "DELETE FROM melon_file_edits WHERE event=$1",[String(last.event)]);
    return timeline(root,path,current);
  }
  const asset=current && last ? String(last.asset) : randomUUID();
  async function record(file:FileState,author:string,pending:number) {
    const event=randomUUID();
    await sql(`INSERT INTO melon_file_edits(event,scope,asset,path,author,saved,digest,body,pending)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,[event,scope,asset,path,author,file.saved,file.revision,file.body,pending]);
    return event;
  }
  if (current && current.revision!==last?.digest) await record(current,"Unknown",0);
  return {
    async replace(body:string,author:string,publish:()=>Promise<void>) {
      const event=await record({body,revision:hash(body),saved:new Date().toISOString()},author,1);
      await publish();
      await sql("UPDATE melon_file_edits SET pending=0 WHERE event=$1",[event]);
    },
    async list(offset:number) {
      return sql(`SELECT event,author,saved,digest FROM melon_file_edits
        WHERE scope=$1 AND asset=$2 AND pending=0 ORDER BY position DESC LIMIT 51 OFFSET $3`,[scope,asset,offset]);
    },
    async previous(event:string) {
      const [row]=await sql("SELECT body,digest FROM melon_file_edits WHERE scope=$1 AND asset=$2 AND event=$3 AND pending=0",[scope,asset,event]);
      return row && hash(String(row.body))===row.digest ? {body:String(row.body)} : null;
    },
  };
}
