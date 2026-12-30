import { isUtf8 } from "node:buffer";
import { watch } from "node:fs";
import { join } from "node:path";
import type { ReadWriteFs } from "just-bash";

type Entry = { path: string; size: number; text: string };
type Page = { children: string[]; files: Entry[] };
type Slot = { root: string; page: Page; expire: () => void };
const pages = new Map<string, Slot>();
let used = 0;
const budget = 64 * 1024 * 1024;

export function invalidateSearch(root: string) {
  for (const slot of pages.values()) if (slot.root === root) slot.expire();
}

// A disposable index per directory. The caller resolves the current grant and
// holds the same document lock as writers. Never cache projected or remote data.
export async function searchFiles(fs: ReadWriteFs, root: string, needle: string, only: string | undefined,
  valid: (path: string) => boolean, limit: number, signal?: AbortSignal) {
  const matches: { path: string }[] = [];
  let bytes = 0;
  function collect(file: Entry) {
    if (file.path.toLowerCase().includes(needle) || file.text.includes(needle)) {
      matches.push({ path: file.path });
      bytes += file.size;
    }
  }

  const pending = [""];
  while (pending.length) {
    signal?.throwIfAborted();
    const prefix = pending.pop()!;
    const key = JSON.stringify([root, prefix, only]);
    const cached = pages.get(key);
    if (cached) {
      pending.push(...cached.page.children);
      cached.page.files.forEach(collect);
      continue;
    }
    const page: Page = { children: [], files: [] };
    let weight = 256;
    let watcher;
    let dirty = false;
    function expire() {
      dirty = true;
      if (pages.get(key)?.page === page) pages.get(key)?.expire();
    }
    // A rename can also invalidate descendants whose watchers still point
    // at the old inode. Drop the whole root when names change.
    try {
      watcher = watch(join(root, prefix), { persistent: false }, event => {
        expire();
        if (event === "rename") invalidateSearch(root);
      });
      watcher.on("error", expire);
    } catch { dirty = true; } // No watch support or descriptor capacity. Scan normally.
    try {
      const entries = await fs.readdirWithFileTypes(prefix || "/");
      for (let i = 0; i < entries.length; i += 16) {
        signal?.throwIfAborted();
        const batch = await Promise.all(entries.slice(i, i + 16).map(async item => {
          const path = prefix + item.name;
          if (item.isSymbolicLink || !valid(path) || (only && path !== only && !only.startsWith(path + "/"))) return;
          if (item.isDirectory) {
            page.children.push(path + "/");
            weight += 64 + path.length * 2;
            return;
          }
          if (!item.isFile) return;
          const stat = await fs.lstat(path);
          if (!stat.isFile || stat.isSymbolicLink) return;
          let text = "";
          if (stat.size <= limit) {
            const data = await fs.readFileBuffer(path);
            if (isUtf8(data) && !data.includes(0)) text = Buffer.from(data).toString("utf8").toLowerCase();
          }
          return { path, size: stat.size, text };
        }));
        for (const file of batch) {
          if (!file) continue;
          collect(file);
          weight += 128 + (file.path.length + file.text.length) * 2;
          if (!dirty && weight <= budget) page.files.push(file);
        }
      }
      pending.push(...page.children);
      if (dirty || !watcher || weight > budget) continue;
      while (pages.size >= 512 || used + weight > budget) pages.values().next().value!.expire();
      const handle = watcher;
      const timer = setTimeout(expire, 120_000).unref();
      pages.set(key, { root, page, expire() {
        pages.delete(key);
        used -= weight;
        clearTimeout(timer);
        handle.close();
      } });
      used += weight;
      watcher = undefined;
    } finally { watcher?.close(); }
  }
  return { matches, bytes };
}
