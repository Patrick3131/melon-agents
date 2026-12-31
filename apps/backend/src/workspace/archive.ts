import { mkdtemp, open, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { writeArchive, type ArchiveItem } from "@melon/agent-runtime/workspace-archive";
import { documentPath, documents, DocumentError } from "./documents";
import type { workspaceDatabases } from "./databases";

type Store = ReturnType<typeof documents>;
type Scope = { store:Store; folder:string; single?:string };
type Options = Scope & {
  directory:string;
  support:Scope[];
  unavailable:string[];
  databases?:ReturnType<typeof workspaceDatabases>;
  check:()=>Promise<void>;
  signal:AbortSignal;
};

function member(store:Store, input:string, path:string):ArchiveItem {
  return {path,async *open() {
    const { handle, stat }=await store.openFile(input);
    try {
      for await (const chunk of handle.createReadStream({ autoClose:false })) yield chunk;
      const after=await handle.stat();
      if (after.size!==stat.size || after.mtimeMs!==stat.mtimeMs) throw new DocumentError(409);
    } finally { await handle.close(); }
  }};
}

async function* tree(store:Store,dir:string,prefix:string,signal:AbortSignal):AsyncGenerator<ArchiveItem> {
  let cursor:string|undefined;
  do {
    signal.throwIfAborted();
    const page=await store.children(dir,cursor);
    for (const child of page.files) {
      const path=prefix+"/"+child.path.split("/").at(-1);
      if (child.directory) yield* tree(store,child.path,path,signal);
      else yield member(store,child.path,path);
    }
    cursor=page.cursor;
  } while (cursor);
}

async function* content(options:Options) {
  const {store,folder,directory,support,databases,signal}=options;
  yield* tree(store,directory,"files",signal);
  if (databases) {
    const list=await databases.run({action:"list"},false,signal);
    if (!("databases" in list)) throw new DocumentError(503);
    const prefix=folder+"/"+(directory ? directory+"/" : "");
    for (const id of list.databases) {
      if (!id.startsWith(prefix)) continue;
      yield {path:"files/"+id.slice(prefix.length)+".sqlite",
        open:async()=> (await databases.download(id,undefined,signal)).stream};
    }
  }
  if (support.length && directory) {
    const parts=directory.split("/");
    for (let depth=0;depth<parts.length;depth++) {
      const path=[...parts.slice(0,depth),"AGENTS.md"].join("/");
      try {
        const {handle}=await store.openFile(path);
        await handle.close();
        yield member(store,path,"support/"+folder+"/"+path);
      } catch(error) {
        if (!(error instanceof DocumentError && error.status===404)) throw error;
      }
    }
  }
  for (const item of support) {
    const prefix="support/"+item.folder;
    if (item.single) yield member(item.store,item.single,prefix+"/"+item.single);
    else yield* tree(item.store,"",prefix,signal);
  }
}

export async function folderArchive(options:Options) {
  const {directory,folder,signal}=options;
  if (directory) documentPath.parse(directory);
  const temp=await mkdtemp(join(tmpdir(),"workspace-export-"));
  const file=join(temp,"folder.zip");
  try {
    await writeArchive(file,content(options),options.unavailable,signal);
    await options.check();
    signal.throwIfAborted();
    const handle=await open(file,"r");
    const filename=encodeURIComponent((directory || folder).split("/").at(-1)!+".zip");
    try {
      return new Response(Readable.toWeb(handle.createReadStream({signal})) as ReadableStream,{
        headers:{"cache-control":"private, no-store","x-content-type-options":"nosniff",
          "content-disposition":"attachment; filename*=UTF-8''"+filename,
          "content-type":"application/zip","content-length":String((await handle.stat()).size)},
      });
    } catch (error) {await handle.close();throw error;}
  } finally { await rm(temp,{recursive:true,force:true}); }
}

import { lstat, mkdir, rename } from "node:fs/promises";
import { dirname } from "node:path";
import { withDocuments } from "@melon/agent-runtime/document-mount";
import { restoreArchive } from "@melon/agent-runtime/workspace-archive";
import { invalidateSearch } from "./search-index";

export async function restoreFolder(request:Request, root:string, folder:string, name:string,
  databases:ReturnType<typeof workspaceDatabases>, check:()=>Promise<void>) {
  // Stage outside every shell-visible mount on the same volume. Never merge
  // directories or allow an archive to pick its own destination.
  if (!request.body || !/^[a-z][a-z0-9_-]{0,62}$/.test(name)) throw new DocumentError(400);
  const temp=await mkdtemp(join(dirname(root),".workspace-import-"));
  const file=join(temp,"import.zip"), stage=join(temp,"content");
  try {
    let bytes=0;
    const upload=await open(file,"wx",0o600);
    try {
      for await (const chunk of Readable.fromWeb(request.body as import("node:stream/web").ReadableStream)) {
        if ((bytes+=chunk.length)>544*1024*1024) throw new DocumentError(413);
        await upload.writeFile(chunk);
      }
    } finally { await upload.close(); }
    const manifest=await restoreArchive(file,stage,request.signal).catch(()=>{throw new DocumentError(400);});
    const files=join(stage,"files");
    const copies:{id:string;file:string}[]=[];
    const available:string[]=[];
    for (const entry of manifest.files) {
      const path=entry.path.replace(/^files\//,"");
      documentPath.parse(name+"/"+path);
      if (/\.(sqlite3?|db)$/i.test(path)) {
        if (!entry.path.startsWith("files/") || !path.endsWith(".sqlite")) throw new DocumentError(400);
        const id=folder+"/"+name+"/"+path.slice(0,-7);
        const staged=join(temp,"database-"+copies.length);
        await rename(join(stage,entry.path),staged);
        copies.push({id,file:staged});
      } else if (entry.path.startsWith("files/")) {
        if (/^support($|\/)/i.test(path) && manifest.files.some(f=>f.path.startsWith("support/"))) throw new DocumentError(409);
        available.push(name+"/"+path);
      }
    }
    await mkdir(files,{recursive:true,mode:0o700});
    if (manifest.files.some(f=>f.path.startsWith("support/"))) await rename(join(stage,"support"),join(files,"support"));
    const destination=join(root,name);
    const exists=async()=>!!await lstat(destination).catch(e=>{if(e.code!=="ENOENT") throw e;});
    await check();
    return await withDocuments(root,async()=>{
      if (await exists()) throw new DocumentError(409);
      return databases.importCopies(copies,async()=>{
        await check();
        if (await exists()) throw new DocumentError(409);
        request.signal.throwIfAborted();
        await rename(files,destination);
        invalidateSearch(root,name);
        return {directory:name,files:manifest.files.length,databases:copies.map(c=>c.id),
          first:available.find(p=>p===name+"/plan.md") ?? available[0],unavailable:manifest.unavailable};
      },request.signal);
    });
  } finally { await rm(temp,{recursive:true,force:true}); }
}
