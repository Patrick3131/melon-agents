import {createHash} from "node:crypto";
import {createReadStream,createWriteStream} from "node:fs";
import {mkdir,mkdtemp,open,readFile,rm,link,lstat,realpath} from "node:fs/promises";
import {dirname,join} from "node:path";
import {pipeline} from "node:stream/promises";
import {Transform,type Readable} from "node:stream";
import {isUtf8} from "node:buffer";
import {withDocuments} from "@melon/agent-runtime/document-mount";
import {storage} from "../config";
import type {workspaceDatabases} from "./databases";
import {DocumentError,documentPath} from "./documents";
import {type Origin,scriptAuthor,scriptPath,timeline} from "./timeline";
import {invalidateSearch} from "./search-index";

type Destination={
  root:string;path:string;author:string;signal:AbortSignal;
  origin?:Origin;
  check:()=>Promise<void>;
  database?:{folder:string;store:ReturnType<typeof workspaceDatabases>};
};

// Receive bytes outside all shell mounts, then publish once without replacement.
// The staging area and document roots share the persistent workspace volume.
export async function receiveFile(input:Readable,options:Destination) {
  const {root,author,check,signal,database}=options;
  const path=documentPath.parse(options.path);
  const sqlite=/\.(sqlite3?|db)$/i.test(path);
  if (/-(?:wal|shm|journal)$/i.test(path) || (sqlite && !database)) throw new DocumentError(400);
  const stage=join(storage.directory,"workspace-staging");
  await mkdir(stage,{recursive:true,mode:0o700});
  const dir=await mkdtemp(join(stage,"incoming-"));
  const file=join(dir,"upload");
  try {
    let bytes=0;
    const digest=createHash("sha256");
    const count=new Transform({transform(chunk,_encoding,done) {
      bytes+=chunk.length;
      if (bytes>256*1024*1024) return done(new DocumentError(413));
      digest.update(chunk);
      done(null,chunk);
    }});
    await pipeline(input,count,createWriteStream(file,{flags:"wx",mode:0o600}),{signal});
    const revision=digest.digest("hex");
    const handle=await open(file,"r+");
    const header=Buffer.alloc(16);
    try {await handle.read(header);await handle.sync();} finally {await handle.close();}
    const verify=async()=>{signal.throwIfAborted();await check();signal.throwIfAborted();};
    await verify();
    if (sqlite && database) {
      const id=database.folder+"/"+path.replace(/\.(sqlite3?|db)$/i,"");
      await database.store.importCopies([{id,file}],verify,signal);
      return {database:id,bytes,revision};
    }
    if (header.toString("latin1")==="SQLite format 3\0") throw new DocumentError(400);
    return await withDocuments(root,async fs=>{
      await verify();
      const base=await realpath(root);
      const target=join(base,path);
      await fs.mkdir(dirname(path),{recursive:true});
      if (await realpath(dirname(target))!==dirname(target)) throw new DocumentError(403);
      const existing=await lstat(target).catch((e:NodeJS.ErrnoException)=>{
        if (e.code!=="ENOENT") throw e;
      });
      if (existing) {
        if (!existing.isFile() || existing.size!==bytes) throw new DocumentError(409);
        const prior=createHash("sha256");
        for await (const chunk of createReadStream(target,{signal})) prior.update(chunk);
        if (prior.digest("hex")!==revision) throw new DocumentError(409);
        await verify();
        return {path,revision,bytes,reused:true};
      }
      const publish=async()=>{
        await verify();
        await link(file,target);
      };
      const data=bytes<=1024*1024 && /\.(md|txt|csv|json)$/i.test(path) ? await readFile(file) : undefined;
      if (data && isUtf8(data) && !data.includes(0)) {
        const history=await timeline(root,path,null);
        await history.replace(data.toString("utf8"),author,publish,"import",path,history.asset,options.origin);
      } else {
        await publish();
        if (scriptPath(path)) await scriptAuthor(root,path,revision,author);
      }
      invalidateSearch(root,path);
      return {path,revision,bytes,reused:false};
    });
  } finally {await rm(dir,{recursive:true,force:true});}
}
