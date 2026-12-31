import { documentRoot } from "@melon/agent-runtime/document-root";
import type { Collection } from "./knowledge";
import { isUtf8 } from "node:buffer";
import {timeline} from "./timeline";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { withDocuments } from "@melon/agent-runtime/document-mount";
import { dirname, join } from "node:path";
import { constants } from "node:fs";
import { open, realpath, lstat, rename, unlink } from "node:fs/promises";
import type { ReadWriteFs } from "just-bash";
import { invalidateSearch, searchFiles } from "./search-index";
import { storage } from "../config";

// The caller supplies an authorization function bound to the authenticated
// product and audience. No document operation accepts an agent or workspace ID.
export type DocumentGrant = {
  team?: string;
  database?: string;
  binding?: string;
  knowledge?: Collection[];
  collectionRoot?: string;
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
  body: z
    .string()
    .refine((value) => !value.includes("\0") && value.isWellFormed()),
});
export function directoryFor({
  agent,
  audience,
}: Pick<DocumentGrant, "agent" | "audience">) {
  return documentRoot(storage.directory, storage.postgres ? "postgres" : "local", agent, audience);
}

function parse<T>(schema: z.ZodType<T>, value: unknown) {
  const result = schema.safeParse(value);
  if (!result.success) throw new DocumentError(400);
  return result.data;
}

const tracked = (path:string) => /\.(md|txt|csv|json)$/i.test(path);
const limit = 1024 * 1024;
async function readFile(fs: ReadWriteFs, path: string) {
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
    const identity = JSON.stringify([grant.agent, grant.audience, grant.author, grant.binding, root]);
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
            invalidateSearch(root);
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
    async edits(input:string,offset=0,event?:string) {
      const path=parse(documentPath,input);
      if (!tracked(path)) throw new DocumentError(400);
      const root=await access(true);
      return withDocuments(root,async fs=>{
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
        const log=tracked(path) ? await timeline(root,path,current) : null;
        if (current?.body === body) return current;
        if (!current && parent) throw new DocumentError(404);
        if ((current?.revision ?? null) !== parent)
          throw new DocumentError(409);
        await access(true);
        await fs.mkdir(dirname(path), { recursive: true });
        const base=await realpath(root);
        const parentDir=join(base,dirname(path));
        if (await realpath(parentDir)!==parentDir) throw new DocumentError(403);
        const publish=async()=>{
          const temp=join(parentDir,".save-"+randomUUID());
          const file=await open(temp,"wx",0o600);
          try {
            try { await file.writeFile(body); await file.sync(); }
            finally { await file.close(); }
            await access(true);
            await rename(temp,join(base,path));
          } finally { await unlink(temp).catch(()=>{}); }
        };
        if (log) await log.replace(body,author,publish);
        else await publish();
        invalidateSearch(root);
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
