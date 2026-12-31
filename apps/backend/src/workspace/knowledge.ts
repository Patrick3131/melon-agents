import { realpath, stat } from "node:fs/promises";
import { isAbsolute, parse } from "node:path";
import type { KnowledgeCaller, KnowledgeSource } from "@melon/agent-runtime/host";
import { documentPath, DocumentError } from "./documents";

export type Collection = {
  id: string;
  label: string;
  workspacePath?: string;
  documentFile?: string;
  paths?: string[];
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
  const result = await Promise.all(authorized.map(async ({ source, access }): Promise<Collection> => {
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
        (document?.writerRoles?.includes(caller.role) || (id === "guide" && !document?.writerRoles));
      return {
        ...(localWrite && storage.fixed && {fixed:storage.fixed}),
        id, label, root, writable: localWrite && !(caller.kind === "agent" && (document || source.lesson)),
        ...(editor && source.lesson && { lesson: true }),
        ...(editor && document && { edit: { file: document.file, maxLength: document.maxLength } }),
        ...(storage.kind === "snapshot" && {
          paths: storage.paths, revision: storage.revision, syncedAt: storage.syncedAt, stale: storage.stale,
        }),
      };
    } catch {
      return { id, label, writable: false, unavailable: true };
    }
  }));
  return result.map((item, index) => {
    const source = authorized[index].source;
    return { ...item, workspacePath: source.workspacePath, documentFile: source.document?.file };
  });
}

// Use the same published path for model hints, file reads and protected edits.
export function location(source: Collection, team: boolean) {
  if (!source.workspacePath) return (team ? "/agent/" : "/workspace/knowledge/") + source.id + "/";
  return "/workspace/" + source.workspacePath + (source.documentFile ? "" : "/");
}

export function fileAt(source: Collection, path: string, team: boolean) {
  const base = location(source, team);
  if (source.workspacePath && source.documentFile) return path === base ? source.documentFile : undefined;
  return path.startsWith(base) ? path.slice(base.length) : undefined;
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
  return sources.flatMap(({ id, root, writable, workspacePath }) => root && !workspacePath ? [{ id, root, writable }] : []);
}
