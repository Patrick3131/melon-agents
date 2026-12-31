import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { lstat, mkdir, mkdtemp, open, readFile, rename, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { Zip, ZipDeflate } from "fflate";
import { openPromise } from "yauzl";
import { z } from "zod";
import { validateImport } from "./sqlite/index";

const MiB = 1024 * 1024;
const maxFiles = 20000, maxBytes = 512 * MiB;
const manifestName = "manifest.json";
const record = z.strictObject({
  path:z.string().max(600), bytes:z.number().int().nonnegative().max(256*MiB),
  sha256:z.string().regex(/^[0-9a-f]{64}$/),
});
const format = z.strictObject({
  version:z.literal(1), files:z.array(record).min(1).max(maxFiles),
  unavailable:z.array(z.string().max(128)).max(500),
});
export type ArchiveItem = {path:string; open:()=>AsyncIterable<Uint8Array> | Promise<AsyncIterable<Uint8Array>>};
type RecordEntry = z.infer<typeof record>;

function paths() {
  const seen = new Map<string,string>();
  return (path:string) => {
    if (path.length>600 || !/^(files|support)\//.test(path) || path!==path.normalize("NFC") ||
        /\.(sqlite|db)-(shm|wal|journal)$/i.test(path)) throw Error("Invalid archive path");
    let prefix = "";
    for (const part of path.split("/")) {
      if (!/^[\p{L}\p{N}_][\p{L}\p{N}\p{M} _.,&()@+-]{0,127}$/u.test(part) ||
          /[. ]$/.test(part) || /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\.|$)/i.test(part))
        throw Error("Unsafe archive name");
      prefix += (prefix ? "/" : "") + part;
      const key = prefix.toLowerCase();
      const value = prefix===path ? prefix : prefix+"/";
      if (seen.has(key) && (prefix===path || seen.get(key)!==value)) throw Error("Archive name collision");
      seen.set(key,value);
    }
  };
}

// Read one authorized file at a time. Finalize the manifest only after every
// stream has ended. The caller publishes the completed temporary file.
export async function writeArchive(destination:string, entries:AsyncIterable<ArchiveItem>,
  unavailable:string[]=[], signal?:AbortSignal) {
  const output = await open(destination,"wx",0o600);
  const reserve = paths();
  const files:RecordEntry[] = [];
  let total = 0, finished = false;
  try {
    const zip = new Zip((error,chunk,final) => {
      if (error) throw error;
      writeFileSync(output.fd,chunk);
      finished = final;
    });
    for await (const item of entries) {
      signal?.throwIfAborted();
      reserve(item.path);
      if (files.length>=maxFiles) throw Error("Too many files in archive");
      const file = new ZipDeflate(item.path,{level:1});
      zip.add(file);
      const hash = createHash("sha256");
      let bytes = 0;
      for await (const chunk of await item.open()) {
        signal?.throwIfAborted();
        bytes += chunk.length;
        total += chunk.length;
        if (total>maxBytes || bytes>256*MiB) throw Error("Archive size limit exceeded");
        hash.update(chunk);
        file.push(chunk,false);
      }
      file.push(new Uint8Array(),true);
      files.push({path:item.path,bytes,sha256:hash.digest("hex")});
    }
    const manifest = format.parse({version:1,files,unavailable});
    const body = Buffer.from(JSON.stringify(manifest,null,2));
    if (body.length>16*MiB) throw Error("Archive manifest too large");
    const file = new ZipDeflate(manifestName,{level:1});
    zip.add(file);
    file.push(body,true);
    zip.end();
    if (!finished) throw Error("Incomplete archive");
    await output.sync();
    return manifest;
  } catch (error) {
    await rm(destination,{force:true});
    throw error;
  } finally { await output.close(); }
}

// Never extract a user name into a live mount. All members are ordinary files
// under a new private root, with no executable bits, links or external paths.
async function unpack(input:string, stage:string, signal?:AbortSignal) {
  const stat = await lstat(input);
  if (!stat.isFile() || stat.size>maxBytes+32*MiB) throw Error("Invalid archive size");
  const zip = await openPromise(input,{strictFileNames:true,validateEntrySizes:true,autoClose:false});
  const reserve = paths();
  const actual = new Map<string,RecordEntry>();
  let total=0;
  try {
    if (zip.entryCount>maxFiles+1) throw Error("Too many files in archive");
    for await (const entry of zip.eachEntry()) {
      signal?.throwIfAborted();
      const path=entry.fileName;
      const mode=(entry.externalFileAttributes>>>16)&0xf000;
      if ((mode && mode!==0x8000) || entry.isEncrypted() || ![0,8].includes(entry.compressionMethod))
        throw Error("Unsupported archive member");
      if (path!==manifestName) reserve(path);
      const limit=path===manifestName ? 16*MiB : 256*MiB;
      if (entry.uncompressedSize>limit || (total+=entry.uncompressedSize)>maxBytes+16*MiB)
        throw Error("Archive size limit exceeded");
      const target=join(stage,path);
      await mkdir(dirname(target),{recursive:true,mode:0o700});
      const output=await open(target,"wx",0o600);
      const hash=createHash("sha256");
      let bytes=0;
      try {
        for await (const chunk of await zip.openReadStreamPromise(entry)) {
          signal?.throwIfAborted();
          bytes+=chunk.length;
          if (bytes>entry.uncompressedSize) throw Error("Invalid member size");
          hash.update(chunk);
          await output.writeFile(chunk);
        }
        if (bytes!==entry.uncompressedSize) throw Error("Truncated archive");
        if (path!==manifestName) actual.set(path,{path,bytes,sha256:hash.digest("hex")});
      } finally { await output.close(); }
    }
  } finally { zip.close(); }
  const manifest=format.parse(JSON.parse(await readFile(join(stage,manifestName),"utf8")));
  for (const expected of manifest.files) {
    const file=actual.get(expected.path);
    if (!file || file.bytes!==expected.bytes || file.sha256!==expected.sha256) throw Error("Archive checksum mismatch");
    actual.delete(expected.path);
  }
  if (actual.size) throw Error("Unlisted archive members");
  for (const file of manifest.files) {
    if (/\.(sqlite3?|db)$/i.test(file.path)) await validateImport(join(stage,file.path),signal);
  }
  return manifest;
}

export async function restoreArchive(input:string, destination:string, signal?:AbortSignal) {
  const target=resolve(destination);
  const stage=await mkdtemp(join(dirname(target),".restore-"));
  try {
    const manifest=await unpack(input,stage,signal);
    signal?.throwIfAborted();
    if (await lstat(target).catch(e=>{if(e.code!=="ENOENT") throw e;}))
      throw Error("Choose a new restore directory");
    await rename(stage,target);
    return manifest;
  } finally { await rm(stage,{recursive:true,force:true}); }
}
