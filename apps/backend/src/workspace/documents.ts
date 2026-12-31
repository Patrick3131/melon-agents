import { documentRoot } from "@melon/agent-runtime/document-root";
import type { Installation } from "@melon/agent-runtime/host";
import type { Collection } from "./knowledge";
import { isUtf8 } from "node:buffer";
import {scriptPath,scriptAuthor,timeline,alias,locate,deletedFile,settle,trash} from "./timeline";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { withDocuments } from "@melon/agent-runtime/document-mount";
import { dirname, join } from "node:path";
import { constants } from "node:fs";
import { open, realpath, lstat, link, rename, unlink } from "node:fs/promises";
import type { ReadWriteFs } from "just-bash";
import { invalidateSearch, searchFiles } from "./search-index";
import { storage } from "../config";

// The caller supplies an authorization function bound to the authenticated
// product and audience. No document operation accepts an agent or workspace ID.
export type DocumentGrant = {
  team?: string;
  teamRoot?: string | null;
  connected?: string;
  references?: NonNullable<Installation["sharedWorkspace"]>["references"];
  actor?: string;
  database?: string;
  binding?: string;
  knowledge?: Collection[];
  collectionRoot?: string;
  fixed?: string[];
  agent: string;
  audience: string;
  author: string;
  writable: boolean;
};
type Authorize = () => Promise<DocumentGrant | null>;

export class DocumentError extends Error {
  constructor(public readonly status: 400 | 403 | 404 | 409 | 413 | 503) {
    super(
      {
        400: "Invalid document request",
        403: "Workspace access denied",
        404: "Document unavailable",
        409: "This file changed. Copy your draft and reopen the latest file before saving.",
        413: "Document too large",
        503: "Document temporarily unavailable",
      }[status],
    );
  }
}
export const documentPath = z
  .string()
  .max(512)
  .refine(
    (value) =>
      value === value.normalize("NFC") &&
      value
        .split("/")
        .every(
          (part) =>
            /^[\p{L}\p{N}_][\p{L}\p{N}\p{M} _.,&()@+-]{0,127}$/u.test(part) &&
            !/[. ]$/.test(part),
        ),
  );
const revisionId = z.string().regex(/^[a-f0-9]{64}$/);
export const documentInput = z.strictObject({
  path: documentPath,
  parent: revisionId.nullable(),
  asset: z.uuid().optional(),
  body: z
    .string()
    .refine((value) => !value.includes("\0") && value.isWellFormed()),
});
export function directoryFor({
  agent,
  audience, teamRoot,
}: Pick<DocumentGrant, "agent" | "audience" | "teamRoot">) {
  return teamRoot ?? documentRoot(storage.directory, storage.postgres ? "postgres" : "local", agent, audience);
}

function parse<T>(schema: z.ZodType<T>, value: unknown) {
  const result = schema.safeParse(value);
  if (!result.success) throw new DocumentError(400);
  return result.data;
}

export const tracked = (path:string) => /\.(md|txt|csv|json)$/i.test(path);
const managedPath=documentPath.refine(tracked);
const source={path:managedPath,parent:revisionId,asset:z.uuid().optional()};
const fileAction=z.discriminatedUnion("kind",[
  z.strictObject({kind:z.literal("identify"),...source}),
  z.strictObject({kind:z.literal("resolve"),asset:z.uuid()}),
  z.strictObject({kind:z.literal("alias"),path:managedPath}),
  z.strictObject({kind:z.literal("trashList"),offset:z.number().int().nonnegative().default(0)}),
  z.strictObject({kind:z.literal("move"),...source,target:managedPath}),
  z.strictObject({kind:z.literal("copy"),...source,target:managedPath}),
  z.strictObject({kind:z.literal("trash"),...source}),
  z.strictObject({kind:z.literal("restore"),asset:z.uuid(),target:managedPath}),
]);

async function reconcile(root:string,fs:ReadWriteFs) {
  await settle(root,async path=>await fs.exists(path) ? (await readFile(fs,path)).revision : null);
}
async function checkedPath(root:string,path:string,create=false) {
  const full=join(await realpath(root),path);
  const check=create ? dirname(full) : full;
  if (await realpath(check)!==check) throw new DocumentError(403);
  if (create && await lstat(full).catch((e:NodeJS.ErrnoException)=>{
    if (e.code!=="ENOENT") throw e;
  })) throw new DocumentError(409);
  return full;
}

async function publishFile(fs:ReadWriteFs,root:string,path:string,body:string,access:(write:boolean)=>Promise<string>,replace=false) {
  await fs.mkdir(dirname(path),{recursive:true});
  const target=await checkedPath(root,path,!replace);
  const temp=join(dirname(target),".save-"+randomUUID());
  const file=await open(temp,"wx",0o600);
  try {
    try { await file.writeFile(body); await file.sync(); }
    finally { await file.close(); }
    await access(true);
    if (replace) await rename(temp,target);
    else await link(temp,target);
  } finally { await unlink(temp).catch(()=>{}); }
}

const limit = 1024 * 1024;
export async function readFile(fs: ReadWriteFs, path: string) {
  if (!(await fs.exists(path))) throw new DocumentError(404);
  const stat = await fs.lstat(path);
  if (!stat.isFile || stat.isSymbolicLink) throw new DocumentError(404);
  if (stat.size > limit) throw new DocumentError(413);
  const bytes = await fs.readFileBuffer(path);
  if (!isUtf8(bytes)) throw new DocumentError(400);
  const body = Buffer.from(bytes).toString("utf8");
  if (body.includes("\0")) throw new DocumentError(400);
  return {
    path,
    body,
    saved: stat.mtime.toISOString(),
    revision: createHash("sha256").update(bytes).digest("hex"),
  };
}

export function directoryPage(entries: { path: string; directory: boolean }[], cursor?: string, reveal?: string) {
  const revision = createHash("sha256").update(JSON.stringify(entries)).digest("hex");
  const [stamp, position] = cursor?.split(":") ?? [];
  const offset = Number(position ?? 0);
  if (cursor && (!/^([a-f0-9]{64}):[0-9]+$/.test(cursor) || !Number.isSafeInteger(offset)))
    throw new DocumentError(400);
  if (cursor && stamp !== revision) throw new DocumentError(409);
  const files = entries.slice(offset, offset + 100);
  const next = offset + files.length;
  const target = reveal && entries.find(item => reveal === item.path ||
    (item.directory && reveal.startsWith(item.path + "/")));
  return { files, revision, count: entries.length,
    ...(target && !files.includes(target) && { revealed: target }),
    ...(next < entries.length && { cursor: revision + ":" + next }) };
}

export function documents(authorize: Authorize) {
  let author: string;
  let fixed:string[]=[];
  let binding: string | undefined;
  async function access(write = false) {
    const grant = await authorize();
    if (
      !grant?.agent ||
      !grant.audience ||
      !grant.author ||
      (write && !grant.writable)
    )
      throw new DocumentError(403);
    const root = grant.collectionRoot ?? directoryFor(grant);
    const identity = JSON.stringify([grant.agent, grant.audience, grant.author, grant.binding, root, grant.fixed ?? []]);
    fixed=grant.fixed ?? [];
    author = grant.author;
    binding ??= identity;
    if (binding !== identity) throw new DocumentError(403);
    return root;
  }

  return {
    async initialize(defaults: Record<string, string>) {
      const root = await access(true);
      return withDocuments(root, async (fs) => {
        await access(true);
        for (const [path, body] of Object.entries(defaults)) {
          parse(documentPath, path);
          if (!(await fs.exists(path))) {
            if (Buffer.byteLength(body) > limit) throw new DocumentError(413);
            await fs.mkdir(dirname(path), { recursive: true });
            await fs.writeFile(path, body);
            invalidateSearch(root,path);
          }
        }
      });
    },
    async children(directory: string, cursor?: string, reveal?: string) {
      const prefix = directory ? parse(documentPath, directory) + "/" : "";
      return withDocuments(await access(), async fs => {
        if (directory && (!await fs.exists(directory) || !(await fs.lstat(directory)).isDirectory))
          throw new DocumentError(404);
        const entries = await fs.readdirWithFileTypes(directory || "/");
        const visible = entries.filter(item => (item.isDirectory || item.isFile) && !item.isSymbolicLink &&
          documentPath.safeParse(prefix + item.name).success)
          .map(item => ({ path: prefix + item.name, directory: item.isDirectory }))
          .sort((a, b) => Number(b.directory) - Number(a.directory) ||
            (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
        await access();
        return directoryPage(visible, cursor, reveal);
      });
    },
    async names(directory: string) {
      const dir = parse(documentPath, directory);
      return withDocuments(await access(), async fs => {
        await access();
        if (!await fs.exists(dir) || !(await fs.lstat(dir)).isDirectory) return [];
        const entries = await fs.readdirWithFileTypes(dir);
        return entries.filter(item => item.isFile && documentPath.safeParse(dir + "/" + item.name).success)
          .map(item => item.name);
      });
    },
    async openFile(input: string) {
      const root = await access();
      const path = parse(documentPath, input);
      return withDocuments(root, async () => {
        const base = await realpath(root);
        const file = join(base, path);
        // Reject links in every component and confirm the opened inode before
        // returning a descriptor to the caller. Writers use the same root lock.
        if (await realpath(file).catch(() => null) !== file) throw new DocumentError(404);
        const before = await lstat(file);
        if (!before.isFile()) throw new DocumentError(404);
        const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
        try {
          const stat = await handle.stat();
          if (!stat.isFile() || stat.ino !== before.ino || stat.dev !== before.dev || await realpath(file) !== file)
            throw new DocumentError(404);
          await access();
          return {handle, stat, path};
        } catch (error) {
          await handle.close();
          throw error;
        }
      });
    },
    async read(path: string) {
      return withDocuments(await access(), (fs) =>
        readFile(fs, parse(documentPath, path)),
      );
    },
    async list(options: { only?: string; query?: string; offset?: number } = {}, summary?: (count: number, bytes: number) => void, signal?: AbortSignal) {
      const root = await access();
      return withDocuments(root, async (fs) => {
        const { query, offset, only } = parse(
          z.strictObject({
            only: documentPath.optional(),
            query: z.string().max(180).default(""),
            offset: z.number().int().nonnegative().default(0),
          }),
          options,
        );
        const needle = query.toLowerCase();
        if (needle) {
          const { matches, bytes } = await searchFiles(fs, root, needle, only,
            path => documentPath.safeParse(path).success, limit, signal);
          await access();
          summary?.(matches.length, bytes);
          return matches.sort((a,b) => a.path < b.path ? -1 : 1).slice(offset, offset + 100);
        }
        const files: { path: string }[] = [];
        let bytes = 0;
        const dirs = [""];
        while (dirs.length) {
          const dir = dirs.pop()!;
          for (const name of await fs.readdir(dir || "/")) {
            signal?.throwIfAborted();
            const path = dir + name;
            if (!documentPath.safeParse(path).success) continue;
            const stat = await fs.lstat(path);
            if (stat.isSymbolicLink) continue;
            if (only && path !== only && !only.startsWith(path + "/")) continue;
            if (stat.isDirectory) dirs.push(path + "/");
            if (!stat.isFile || stat.size > limit) continue;
            bytes += stat.size;
            files.push({ path });
          }
        }
        summary?.(files.length, bytes);
        return files
          .sort((a, b) => (a.path < b.path ? -1 : 1))
          .slice(offset, offset + 100);
      });
    },
    async manage(input:unknown) {
      const action=parse(fileAction,input);
      const root=await access(true);
      return withDocuments(root,async fs=>{
        await access(true);
        await reconcile(root,fs);
        if (action.kind==="trashList") return trash(root,action.offset);
        if (action.kind==="resolve") {
          const result=await locate(root,action.asset);
          if (!result || result.deleted) throw new DocumentError(404);
          const current=await readFile(fs,result.path);
          if ((await timeline(root,result.path,current)).asset!==action.asset) throw new DocumentError(404);
          return {path:result.path};
        }
        if (action.kind==="alias") {
          const path=await alias(root,action.path);
          if (!path || !await fs.exists(path)) throw new DocumentError(404);
          return {path};
        }
        if ("target" in action) {
          if (fixed.includes(action.target) || await fs.exists(action.target)) throw new DocumentError(409);
        }
        if (action.kind==="restore") {
          const body=await deletedFile(root,action.asset);
          if (body===undefined) throw new DocumentError(404);
          const log=await timeline(root,action.target,null);
          await log.replace(body,author,()=>publishFile(fs,root,action.target,body,access),"restore",action.target,action.asset);
          invalidateSearch(root,action.target);
          return {path:action.target,asset:action.asset};
        }
        const {path,parent,kind}=action;
        const current=await readFile(fs,path);
        if (current.revision!==parent) throw new DocumentError(409);
        const log=await timeline(root,path,current);
        if (action.asset && log.asset!==action.asset) throw new DocumentError(409);
        if (kind==="identify") return {asset:log.asset,path};
        if (kind==="copy") {
          const copy=await timeline(root,action.target,null);
          await copy.replace(current.body,author,()=>publishFile(fs,root,action.target,current.body,access),"copy");
          invalidateSearch(root,action.target);
          return {path:action.target,asset:copy.asset};
        }
        if (fixed.includes(path)) throw new DocumentError(403);
        const from=await checkedPath(root,path);
        const target=kind==="trash" ? path : action.target;
        await log.replace(current.body,author,async()=>{
          if (kind==="trash") {
            await access(true);
            await unlink(from);
          } else {
            await fs.mkdir(dirname(target),{recursive:true});
            const destination=await checkedPath(root,target,true);
            await access(true);
            await rename(from,destination);
          }
        },kind,target);
        invalidateSearch(root,path);
        if (target!==path) invalidateSearch(root,target);
        return {path:target,asset:log.asset};
      });
    },
    async edits(input:string,offset=0,event?:string) {
      const path=parse(documentPath,input);
      if (!tracked(path)) throw new DocumentError(400);
      const root=await access(true);
      return withDocuments(root,async fs=>{
        await reconcile(root,fs);
        const current=await readFile(fs,path);
        const log=await timeline(root,path,current);
        const result=event ? await log.previous(parse(z.uuid(),event)) :
          await log.list(parse(z.number().int().nonnegative(),offset));
        await access(true);
        if (!result) throw new DocumentError(404);
        return result;
      });
    },
    async save(input: z.input<typeof documentInput>) {
      const root = await access(true);
      return withDocuments(root, async (fs) => {
        const { path, parent, body } = parse(documentInput, input);
        if (Buffer.byteLength(body) > limit) throw new DocumentError(413);
        const current = (await fs.exists(path))
          ? await readFile(fs, path)
          : null;
        await reconcile(root,fs);
        const log=tracked(path) ? await timeline(root,path,current) : null;
        if (input.asset && input.asset!==log?.asset) throw new DocumentError(409);
        if (current?.body === body) return current;
        if (!current && parent) throw new DocumentError(404);
        if ((current?.revision ?? null) !== parent)
          throw new DocumentError(409);
        await access(true);
        const publish=()=>publishFile(fs,root,path,body,access,!!current);
        if (log) await log.replace(body,author,publish);
        else {
          await publish();
          if (scriptPath(path)) await scriptAuthor(root,path,createHash("sha256").update(body).digest("hex"),author);
        }
        invalidateSearch(root,path);
        return readFile(fs, path);
      });
    },
  };
}


// Large originals remain available as downloads. A sample is never an edit base.
export async function previewFile(store: ReturnType<typeof documents>, input: string) {
  const { handle, stat, path } = await store.openFile(input);
  try {
    const partial = stat.size > limit;
    const length = partial ? 64 * 1024 : stat.size;
    const data = Buffer.alloc(length);
    let offset = 0;
    while (offset < length) {
      const { bytesRead } = await handle.read(data, offset, length - offset, offset);
      if (!bytesRead) throw new DocumentError(409);
      offset += bytesRead;
    }
    const after = await handle.stat();
    if (after.size !== stat.size || after.mtimeMs !== stat.mtimeMs) throw new DocumentError(409);
    const meta = { path, saved: stat.mtime.toISOString(), bytes: stat.size };
    if (!data.includes(0)) {
      let body: string | undefined;
      try { body = new TextDecoder("utf-8",{fatal:true,ignoreBOM:true}).decode(data,{stream:partial}); }
      catch { /* Treat invalid UTF-8 as binary. */ }
      if (body !== undefined) return partial ? { ...meta, body, preview:"partial" }
        : { ...meta, body, revision:createHash("sha256").update(data).digest("hex") };
    }
    return { ...meta, body:"", preview:"binary" };
  } finally { await handle.close(); }
}
