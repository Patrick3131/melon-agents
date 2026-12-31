import { invalidateSearch } from "./search-index";
import type { ReadWriteFs } from "just-bash";
import { documentPath, readFile, tracked } from "./documents";
import { type Origin, timeline, scriptPath, scriptAuthor } from "./timeline";

// Called only on writable sandbox mounts, while withDocuments holds the lock.
// Observe actual destinations rather than trying to parse shell commands.
// Coalesce successive redirects in one tool call into a single final edit.
export function observeWrites(author:string, source?:(root:string)=>Promise<Origin|undefined>) {
  const changes = new Map<string,Promise<() => Promise<void>>>();
  function observe(root:string,fs:ReadWriteFs) {
    async function prepare(path:string) {
      const current = async () => await fs.exists(path) ? readFile(fs,path) : null;
      const before = await current();
      const revision = before?.revision;
      const log = tracked(path) ? await timeline(root,path,before) : undefined;
      return async () => {
        const after = await current();
        if (revision === after?.revision) return;
        const origin = await source?.(root);
        if (log) await log.observed(after,author,origin);
        else await scriptAuthor(root,path,after?.revision ?? "",author,origin);
      };
    }
    function capture(input:string) {
      const path = input.replace(/^\//,"");
      if (!documentPath.safeParse(path).success) return invalidateSearch(root);
      invalidateSearch(root,path);
      if (!(tracked(path) || scriptPath(path))) return;
      const key = JSON.stringify([root,path]);
      let writing = changes.get(key);
      if (!writing && changes.size < 512) {
        // Binary and oversized files remain writable and downloadable. Avoid
        // retaining an unbounded batch of file bodies in the tool process.
        writing = prepare(path).catch(() => async () => {});
        changes.set(key,writing);
      }
      return writing;
    }
    return new Proxy(fs,{
      get(target,key) {
        const method = Reflect.get(target,key);
        if (typeof method !== "function") return method;
        if (["mkdir","link","symlink"].includes(String(key))) return async (...args:string[]) => {
          const path = args[key === "mkdir" ? 0 : 1].replace(/^\//,"");
          invalidateSearch(root,documentPath.safeParse(path).success ? path : undefined);
          return method.apply(target,args);
        };
        if (!["writeFile","appendFile","rm","cp","mv","createExclusive"].includes(String(key)))
          return method.bind(target);
        return async (...args:string[]) => {
          if (key !== "cp") await capture(args[0]);
          if (key === "cp" || key === "mv") await capture(args[1]);
          return method.apply(target,args);
        };
      },
    });
  }
  async function flush() {
    for (const change of changes.values()) {
      try { await (await change)(); }
      catch { console.warn("Could not reconcile a workspace edit"); }
    }
  }
  return {observe,flush};
}
