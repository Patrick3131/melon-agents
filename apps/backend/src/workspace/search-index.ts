import { isUtf8 } from "node:buffer";
import { watch } from "node:fs";
import { join } from "node:path";
import type { ReadWriteFs } from "just-bash";

type Entry = { path: string; size: number; text: string; modified: number };
type Page = { children: string[]; files: Entry[] };
type Slot = { root: string; prefix: string; page: Page; cursor: number; checked: number; modified: number; expire: () => void };
const pages = new Map<string, Slot>();
let used = 0;
const budget = 64 * 1024 * 1024;

export function invalidateSearch(root: string, path?: string) {
  // Expire the path's ancestors (including newly created directories) and
  // any moved subtree, keeping the indexed contents of sibling folders.
  for (const slot of pages.values()) {
    if (slot.root === root && (!path || path.startsWith(slot.prefix) || slot.prefix.startsWith(path + "/")))
      slot.expire();
  }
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
    let cached = pages.get(key);
    // Filesystem notifications can be coalesced or dropped. Check directory
    // membership and rotate through file metadata without re-reading bodies.
    if (cached && Date.now() - cached.checked >= 500) {
      const slot = cached;
      const files = slot.page.files;
      const stat = await fs.lstat(prefix || "/");
      const changed = !stat.isDirectory || stat.isSymbolicLink || stat.mtime.getTime() !== slot.modified;
      if (changed) invalidateSearch(root);
      else if (files.length) {
        const batch = files.slice(slot.cursor,slot.cursor+8);
        slot.cursor = (slot.cursor+batch.length)%files.length;
        const same = await Promise.all(batch.map(async file => {
          const info = await fs.lstat(file.path).catch(() => undefined);
          return info?.isFile && !info.isSymbolicLink && info.size === file.size && info.mtime.getTime() === file.modified;
        }));
        if (same.includes(false) && pages.get(key) === slot) slot.expire();
      }
      slot.checked = Date.now();
      cached = pages.get(key);
    }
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
    // at the old inode. Missing filenames require a full refresh.
    try {
      watcher = watch(join(root, prefix), { persistent: false }, (event,name) => {
        expire();
        if (event === "rename") invalidateSearch(root,name ? prefix+name : undefined);
      });
      watcher.on("error", expire);
    } catch { dirty = true; } // No watch support or descriptor capacity. Scan normally.
    try {
      const modified = (await fs.lstat(prefix || "/")).mtime.getTime();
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
          return { path, size: stat.size, text, modified: stat.mtime.getTime() };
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
      pages.set(key, { root, prefix, page, modified, cursor: 0, checked: Date.now(), expire() {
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
