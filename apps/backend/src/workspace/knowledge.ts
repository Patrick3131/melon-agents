import { realpath, stat } from "node:fs/promises";
import { isAbsolute, parse } from "node:path";
import type { KnowledgeCaller, KnowledgeSource } from "@melon/agent-runtime/host";

export type Collection = {
  id: string;
  label: string;
  writable: boolean;
  root?: string;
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
  const visible: Collection[] = [];
  for (const source of sources) {
    const { id, label } = source;
    if (!/^[a-z0-9][a-z0-9_-]{0,62}$/.test(id) || ids.has(id) || !label.trim())
      throw Error("Invalid workspace source registration");
    ids.add(id);
    const access = source.access(caller);
    if (access !== "read" && access !== "write") continue;
    if (indexOnly) {
      // The grant is known. Effective editability also requires an open local mount.
      visible.push({ id, label, writable: false });
      continue;
    }
    try {
      const storage = await source.open();
      if (!isAbsolute(storage.root)) throw Error("Absolute directory required");
      const root = await realpath(storage.root);
      if (root === parse(root).root || !(await stat(root)).isDirectory())
        throw Error("Invalid collection");
      visible.push({
        id, label, root, writable: storage.kind === "local" && access === "write",
        ...(storage.kind === "snapshot" && {
          revision: storage.revision, syncedAt: storage.syncedAt, stale: storage.stale,
        }),
      });
    } catch {
      visible.push({ id, label, writable: false, unavailable: true });
    }
  }
  return visible;
}

export function mounted(sources: Collection[] = []) {
  return sources.flatMap(({ id, root, writable }) => root ? [{ id, root, writable }] : []);
}
