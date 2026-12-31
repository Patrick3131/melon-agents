import { fork } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { copyFile, link, lstat, mkdir, open, readdir, rename, rm, unlink } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { z } from "zod";

// A logical workspace path is also the database ID. Encode it as one disk
// component so placement never crosses into a document mount or follows a link.
const name = z.string().max(220).regex(/^(?:[a-z][a-z0-9_-]{0,62}\/(?:[A-Za-z0-9_][A-Za-z0-9_ -]{0,95}\/)+)?[a-z][a-z0-9_-]{0,62}$/);
const diskName = (id: string) => name.parse(id).replaceAll("/", "!");
const downloadName = (id: string) => name.parse(id).split("/").at(-1)!;
const revision = z.string().regex(/^[a-f0-9]{64}$/);
const statement = {
  sql: z.string().trim().min(1).max(65536),
  params: z.array(z.union([z.string().max(65536), z.number().finite(), z.null()])).max(1000).default([]),
};
const statements = z.array(z.strictObject(statement)).max(500);
export const databaseInput = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("list") }),
  z.strictObject({ action: z.literal("schema"), name, snapshot: revision.optional() }),
  z.strictObject({ action: z.literal("history"), name }),
  z.strictObject({ action: z.literal("query"), name, ...statement,
    offset: z.number().int().min(0).default(0), limit: z.number().int().min(1).max(500).default(100),
    revision: revision.optional() }),
  z.strictObject({ action: z.literal("create"), name, statements: statements.default([]) }),
  z.strictObject({ action: z.literal("write"), name, revision, statements: statements.min(1) }),
  z.strictObject({ action: z.literal("delete"), name, revision }),
  z.strictObject({ action: z.literal("restore"), name, revision: revision.nullable(), snapshot: revision }),
]);
export type DatabaseRequest = z.infer<typeof databaseInput>;
const selection = z.strictObject({ ...statement, format: z.enum(["csv","json","xlsx"]), revision });
export const agentDatabaseInput=z.discriminatedUnion("action",[
  ...databaseInput.options,
  selection.extend({action:z.literal("export"),name,path:z.string().min(1).max(620)}),
]);
export type Projection = { source: string; fields: Record<string, readonly string[]> };
type Request = DatabaseRequest | { action:"findRows"; text:string } | { action: "validate" } | ({ action: "project" } & Projection) |
  (z.infer<typeof selection> & { action: "export"; destination: string });
type Result = {
  matches?: string[];
  changes?: number;
  objects?: { name: string; type: string; owner: string; sql: string | null;
    columns?: { name: string; type: string; pk: number; required: number; hidden: number }[];
    references?: Record<string, unknown>[] }[];
  columns?: string[];
  rows?: (string | number | null | { base64: string })[][];
  next?: number;
};
export class DatabaseError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
async function inspect(file: string) {
  try {
    const stat = await lstat(file);
    if (!stat.isFile() || stat.size > 256 * 1024 * 1024) throw new DatabaseError(413, "Invalid database file or size");
    return stat;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
}
// Caller must supply a privately staged, standalone file. Never attach a
// user-supplied path or execute imported SQL in the server process.
export async function validateImport(file:string, signal?:AbortSignal) {
  const stat = await inspect(file);
  if (!stat || stat.size < 512) throw new DatabaseError(400,"Invalid SQLite file");
  const input = await open(file,"r");
  try {
    const header = Buffer.alloc(20);
    await input.read(header);
    if (header.toString("latin1",0,16) !== "SQLite format 3\0" || header[18] !== 1 || header[19] !== 1)
      throw new DatabaseError(400,"Use a self-contained SQLite backup without a WAL");
  } finally { await input.close(); }
  await execute(file,{action:"validate"},signal);
}

async function hash(file: string) {
  const digest = createHash("sha256");
  for await (const chunk of createReadStream(file)) digest.update(chunk);
  return digest.digest("hex");
}

let jobs = 0;
async function execute(file: string, request: Request, signal?: AbortSignal): Promise<Result> {
  signal?.throwIfAborted();
  if (jobs >= 8) throw new DatabaseError(503, "Database busy. Retry shortly.");
  jobs++;
  try {
    const script = createRequire(import.meta.url).resolve("@melon/agent-runtime/workspace-sqlite-worker");
    return await new Promise<Result>((resolve, reject) => {
      const child = fork(script, [], { env: {}, stdio: ["ignore", "ignore", "ignore", "ipc"],
        execArgv: ["--max-old-space-size=96"] });
      const stop = () => { child.kill("SIGKILL"); };
      const timer = setTimeout(stop, 8000);
      signal?.addEventListener("abort", stop, { once: true });
      let answer: { result?: Result; error?: string } | undefined;
      child.once("message", value => { answer = value as typeof answer; });
      child.once("error", reject);
      child.once("close", code => {
        signal?.removeEventListener("abort", stop);
        clearTimeout(timer);
        if (signal?.aborted) reject(signal.reason);
        else if (code !== 0 || !answer) reject(new DatabaseError(503, "Query stopped or exceeded its limit"));
        else if (answer.error) reject(new DatabaseError(400, answer.error));
        else resolve(answer.result!);
      });
      child.send({ file, request });
    });
  } finally { jobs--; }
}

// A hard link pins the published database while a writer prepares a new copy.
const writers = new Map<string, Promise<void>>();
async function serialized<T>(file: string, operation: () => Promise<T>) {
  const before = writers.get(file);
  const pending = Promise.withResolvers<void>();
  writers.set(file, pending.promise);
  try { await before; return await operation(); }
  finally {
    pending.resolve();
    if (writers.get(file) === pending.promise) writers.delete(file);
  }
}

type Change = { name:string; action:"create"|"write"|"delete"|"restore"|"import"; revision:string|null };
export function databases(directory: string, projection?: Projection, changed?: (change:Change)=>Promise<void>) {
  // Notify under the writer lock, after publication. A logging outage must
  // never turn a committed change into a retried write or undo an import.
  async function notify(change:Change) {
    try { await changed?.(change); }
    catch { console.warn("Workspace database change history unavailable"); }
  }
  const fileFor = (id: string) => join(directory, diskName(id) + ".sqlite");
  const history = (id: string) => join(directory, "history", diskName(id));
  async function checkHistory(id: string, create = false) {
    for (const dir of [join(directory,"history"), history(id)]) {
      if (create) await mkdir(dir, {recursive:true, mode:0o700});
      const stat = await lstat(dir).catch(error => {
        if (error.code !== "ENOENT") throw error;
      });
      if (!stat) return false;
      if (!stat.isDirectory()) throw new DatabaseError(400,"Invalid database history");
    }
    return true;
  }
  async function historyEntries(path: string) {
    try {
      if (!(await lstat(path)).isDirectory()) throw new DatabaseError(400, "Invalid database history");
      return await readdir(path, { withFileTypes: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw error;
    }
  }
  async function checkedSnapshot(id: string, digest: string) {
    const path = join(history(id), digest);
    if (!await checkHistory(id) || !await inspect(path) || await hash(path) !== digest)
      throw new DatabaseError(400, "Snapshot unavailable or invalid");
    return path;
  }
  async function snapshot<T>(id: string, read: (path: string, revision: string) => Promise<T>, signal?: AbortSignal) {
    const file = projection?.source ?? fileFor(id);
    const path = join(directory, randomUUID() + ".read");
    if (!await inspect(file)) throw new DatabaseError(404, "Database unavailable");
    await mkdir(directory, { recursive: true, mode: 0o700 });
    try {
      if (projection) await execute(path, { action: "project", ...projection }, signal);
      else await link(file, path);
      return await read(path, await hash(path));
    } finally {
      await rm(path, { force: true });
      if (projection) await rm(path + "-journal", { force: true });
    }
  }
  async function run(input: unknown, writable: boolean, signal?: AbortSignal) {
    if (Buffer.byteLength(JSON.stringify(input) ?? "") > 2 * 1024 * 1024)
      throw new DatabaseError(413, "Request too large");
    const request = databaseInput.parse(input);
    if (projection && request.action !== "query" && !(request.action === "schema" && !request.snapshot))
      throw new DatabaseError(403, "Application data is read only");
    signal?.throwIfAborted();
    await mkdir(directory, { recursive: true, mode: 0o700 });
    if (request.action === "list") {
      const entries = await readdir(directory, { withFileTypes: true });
      const databases = entries.filter(e => e.isFile() && e.name.endsWith(".sqlite"))
        .map(e => e.name.slice(0, -7).replaceAll("!", "/")).filter(id => name.safeParse(id).success).sort();
      const active = new Set(databases);
      const deleted: string[] = [];
      for (const dir of await historyEntries(join(directory, "history"))) {
        const id = dir.name.replaceAll("!", "/");
        if (!dir.isDirectory() || !name.safeParse(id).success || active.has(id)) continue;
        signal?.throwIfAborted();
        if ((await historyEntries(history(id))).some(e => e.isFile() && revision.safeParse(e.name).success))
          deleted.push(id);
      }
      return { databases, ...(deleted.length && { deleted: deleted.sort() }) };
    }
    const id = request.name, file = fileFor(id);
    if (request.action === "history") {
      if (!await checkHistory(id)) return { snapshots: [] };
      const snapshots = [];
      for (const entry of await historyEntries(history(id))) {
        signal?.throwIfAborted();
        if (!entry.isFile() || !revision.safeParse(entry.name).success) continue;
        const stat = await inspect(join(history(id), entry.name));
        if (stat) snapshots.push({ revision: entry.name, modified: stat.mtime.toISOString(), bytes: stat.size });
      }
      return { snapshots: snapshots.sort((a,b) => b.modified.localeCompare(a.modified)) };
    }
    if (request.action === "schema" && request.snapshot) {
      const prior = await checkedSnapshot(id, request.snapshot);
      return { ...await execute(prior, { action: "validate" }, signal), revision: request.snapshot, readOnly: true };
    }
    if (request.action === "query" || request.action === "schema")
      return snapshot(id, async (path, current) => {
        if (request.action === "query" && request.revision && request.revision !== current)
          throw new DatabaseError(409, "Data changed. Refresh the table.");
        return { ...await execute(path, request, signal), revision: current, ...(projection && { readOnly: true }) };
      }, signal);
    if (!writable) throw new DatabaseError(403, "Read-only database");
    return serialized(file, async () => {
      signal?.throwIfAborted();
      const current = await inspect(file) ? await hash(file) : null;
      if ((request.action === "create" ? null : request.revision) !== current)
        throw new DatabaseError(409, "Database changed. Reopen before editing.");
      if (current) {
        await checkHistory(id, true);
        await link(file, join(history(id), current)).catch(error => {
          if (error.code !== "EEXIST") throw error;
          // Never discard the live copy if an earlier snapshot is damaged.
          return checkedSnapshot(id, current);
        });
      }
      if (request.action === "delete") {
        signal?.throwIfAborted();
        await unlink(file);
        await notify({name:id,action:"delete",revision:null});
        return { deleted: id, snapshot: current };
      }
      const stage = join(directory, randomUUID() + ".stage");
      try {
        if (request.action === "restore") {
          await copyFile(await checkedSnapshot(id, request.snapshot), stage);
        } else if (current) await copyFile(file, stage);
        const result = await execute(stage, request.action === "restore" ? { action: "validate" } : request, signal);
        await inspect(stage);
        const next = await hash(stage);
        if (request.action === "restore" && next !== request.snapshot)
          throw new DatabaseError(409, "Snapshot changed during restore");
        const handle = await open(stage, "r+");
        try { await handle.chmod(0o600); await handle.sync(); } finally { await handle.close(); }
        signal?.throwIfAborted();
        await rename(stage, file);
        await notify({name:id,action:request.action,revision:next});
        return { ...result, revision: next };
      } finally {
        await Promise.all(["", "-journal", "-wal", "-shm"].map(suffix => rm(stage + suffix, { force: true })));
      }
    });
  }
  async function download(id: string, filter?: unknown, signal?: AbortSignal) {
    name.parse(id);
    if (projection && !filter) throw new DatabaseError(403, "Export a table from the connected database");
    return snapshot(id, async (path, current) => {
      const query = filter === undefined ? undefined : selection.parse(filter);
      if (query && query.revision !== current) throw new DatabaseError(409, "Data changed. Refresh before exporting.");
      const destination = join(directory, randomUUID() + ".export");
      try {
        if (query) await execute(path, { ...query, action: "export", destination }, signal);
        signal?.throwIfAborted();
        // Pin the open descriptor before the temporary name is removed.
        const handle = await open(query ? destination : path, "r");
        const size = (await handle.stat()).size;
        return { stream: handle.createReadStream({ signal }), size, revision: current,
          filename: downloadName(id) + "." + (query?.format ?? "sqlite") };
      } finally { if (query) await rm(destination, { force: true }); }
    }, signal);
  }
  // Only for private staged copies. All destination locks are acquired in
  // stable order before any new name is linked into managed storage.
  async function importCopies<T>(copies:{id:string;file:string}[], publish:()=>Promise<T>, signal?:AbortSignal) {
    if (projection) throw new DatabaseError(403,"Application data is read only");
    if (copies.length>100) throw new DatabaseError(413,"Too many databases");
    const sorted=copies.map(c=>({...c,dest:fileFor(c.id)})).sort((a,b)=>a.dest<b.dest?-1:a.dest>b.dest?1:0);
    if (new Set(sorted.map(c=>c.dest)).size!==sorted.length) throw new DatabaseError(409,"Duplicate database");
    await mkdir(directory,{recursive:true,mode:0o700});
    for (const copy of sorted) await validateImport(copy.file,signal);
    async function acquire(i:number):Promise<T> {
      if (i<sorted.length) return serialized(sorted[i].dest,()=>acquire(i+1));
      const installed:string[]=[];
      try {
        for (const {file,dest,id} of sorted) {
          signal?.throwIfAborted();
          if (await inspect(dest) || await checkHistory(id)) throw new DatabaseError(409,"Database already exists");
          await link(file,dest);
          installed.push(dest);
        }
        signal?.throwIfAborted();
        const result = await publish();
        if (changed) for (const {id,dest} of sorted) {
          const revision = await hash(dest).catch(()=>null);
          await notify({name:id,action:"import",revision});
        }
        return result;
      } catch (error) {
        for (const file of installed) await unlink(file);
        throw error;
      }
    }
    return acquire(0);
  }
  async function findRows(id:string, text:string, signal?:AbortSignal) {
    const term = z.string().trim().min(2).max(180).parse(text);
    return snapshot(name.parse(id), async path => {
      const result = await execute(path, { action:"findRows", text:term }, signal);
      return result.matches ?? [];
    }, signal);
  }
  return { run, snapshot, download, importCopies, findRows };
}
