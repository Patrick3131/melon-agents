import { AsyncLocalStorage } from "node:async_hooks";
import { mkdir } from "node:fs/promises";
import type { JustBashFilesystemContext } from "eve/experimental/sandbox/just-bash";
import { ReadWriteFs, type IFileSystem } from "just-bash";

// Eve can reuse a live shell. Bind the directory to the authorized tool call,
// never to the first user of that shell or a path supplied by the model.
const active = new AsyncLocalStorage<ReadWriteFs>();

// One backend process per installation. Serialize dashboard compare-and-save
// with individual shell/file operations, without locking unrelated collections.
const pending = new Map<string, Promise<void>>();
export async function withDocuments<T>(
  root: string,
  operation: (fs: ReadWriteFs) => Promise<T>,
) {
  const prior = pending.get(root);
  const next = Promise.withResolvers<void>();
  pending.set(root, next.promise);
  try {
    await prior;
    await mkdir(root, { recursive: true });
    const fs = new ReadWriteFs({ root });
    return await active.run(fs, operation, fs);
  } finally {
    next.resolve();
    if (pending.get(root) === next.promise) pending.delete(root);
  }
}

export async function mountDocuments({
  justBash,
  defaultFilesystem,
}: JustBashFilesystemContext) {
  const mountPoint = "/workspace/documents";
  await defaultFilesystem.mkdir(mountPoint, { recursive: true });
  const filesystem = new Proxy({} as IFileSystem, {
    get(_, key) {
      const current = active.getStore();
      if (!current) throw Error("No workspace grant for this operation");
      const value = Reflect.get(current, key);
      return typeof value === "function" ? value.bind(current) : value;
    },
  });
  return new justBash.MountableFs({
    base: defaultFilesystem as IFileSystem,
    mounts: [{ mountPoint, filesystem }],
  });
}
