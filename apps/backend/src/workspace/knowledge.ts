import { realpath, stat } from "node:fs/promises";
import { isAbsolute, parse } from "node:path";
import type { KnowledgeCaller, KnowledgeSource } from "@melon/agent-runtime/host";
import { documentPath, DocumentError } from "./documents";

export type Collection = {
  inheritScopeFrom?: string;
  id: string;
  label: string;
  writable: boolean;
  root?: string;
  fixed?: string[];
  lesson?: boolean;
  edit?: { file: string; maxLength: number };
  // Request-local only. Never pass a reader or its output to Eve's memo.
  projection?: Extract<Awaited<ReturnType<KnowledgeSource["open"]>>, { kind: "on-demand" }>;
  revision?: string;
  syncedAt?: string;
  stale?: boolean;
  unavailable?: boolean;
};

// Only the trusted installation resolves directories. Never accept a path from
// the dashboard or the model, including when a source is temporarily offline.
export async function collections(
  sources: readonly KnowledgeSource[] = [],
  caller: KnowledgeCaller,
  indexOnly = false,
): Promise<Collection[]> {
  const ids = new Set<string>();
  // Share one fresh caller across this request's opens only. Installations can
  // coalesce authorization checks without carrying access over to another turn.
  const request = { ...caller };
  const authorized = sources.flatMap(source => {
    const { id, label } = source;
    if (!/^[a-z0-9][a-z0-9_-]{0,62}$/.test(id) || ids.has(id) || !label.trim())
      throw Error("Invalid workspace source registration");
    ids.add(id);
    const access = source.access(request);
    return access === "read" || access === "write" ? [{ source, access }] : [];
  });
  return Promise.all(authorized.map(async ({ source, access }): Promise<Collection> => {
    const { id, label } = source;
    if (indexOnly) return { id, label, writable: false };
    try {
      const storage = await source.open(request);
      if (storage.kind === "on-demand") {
        if (access !== "read" || source.document || !storage.scope || !storage.paths.length ||
            new Set(storage.paths).size !== storage.paths.length ||
            storage.paths.some(path => !documentPath.safeParse(path).success))
          throw Error("Invalid read-only collection");
        return { id, label, writable: false, projection: storage };
      }
      if (!isAbsolute(storage.root)) throw Error("Absolute directory required");
      const root = await realpath(storage.root);
      if (root === parse(root).root || !(await stat(root)).isDirectory())
        throw Error("Invalid collection");
      const localWrite = storage.kind === "local" && access === "write";
      const { document } = source;
      const editor = localWrite && caller.kind === "agent" && caller.role &&
        document?.writerRoles?.includes(caller.role);
      return {
        ...(source.inheritScopeFrom && storage.kind === "local" && (!source.document || source.id === "guide") && !source.lesson && { inheritScopeFrom: source.inheritScopeFrom }),
        ...(localWrite && storage.fixed && {fixed:storage.fixed}),
        id, label, root, writable: localWrite && !(caller.kind === "agent" && (document || source.lesson)),
        ...(editor && source.lesson && { lesson: true }),
        ...(editor && document && !source.lesson && { edit: { file: document.file, maxLength: document.maxLength } }),
        ...(storage.kind === "snapshot" && {
          revision: storage.revision, syncedAt: storage.syncedAt, stale: storage.stale,
        }),
      };
    } catch {
      return { id, label, writable: false, unavailable: true };
    }
  }));
}

export async function readProjection(source: NonNullable<Collection["projection"]>, path: string) {
  if (!source.paths.includes(path)) throw new DocumentError(404);
  let body: string;
  try {
    body = await source.read(path);
  } catch {
    throw new DocumentError(503);
  }
  if (typeof body !== "string" || body.includes("\0") || !body.isWellFormed()) throw new DocumentError(503);
  if (Buffer.byteLength(body) > 1024 * 1024) throw new DocumentError(413);
  return body;
}

export function mounted(sources: Collection[] = []) {
  return sources.flatMap(({ id, root, writable }) => root ? [{ id, root, writable }] : []);
}
