import { AsyncLocalStorage } from "node:async_hooks";
import { mkdir } from "node:fs/promises";
import type { JustBashFilesystemContext } from "eve/experimental/sandbox/just-bash";
import { MountableFs, OverlayFs, ReadWriteFs, type IFileSystem } from "just-bash";

// Eve can reuse a live shell. Bind the directory to the authorized tool call,
// never to the first user of that shell or a path supplied by the model.
type Source = { id: string; root: string; writable: boolean };
type Mounts = { documents: IFileSystem; knowledge: IFileSystem };
const active = new AsyncLocalStorage<Mounts>();

function reader(root: string) {
  return new OverlayFs({ mountPoint: "/", root, readOnly: true });
}

// One backend process per installation. Serialize dashboard compare-and-save
// with individual shell/file operations, without locking unrelated collections.
const pending = new Map<string, Promise<void>>();
async function locked<T>(root: string, operation: () => Promise<T>) {
  const prior = pending.get(root);
  const next = Promise.withResolvers<void>();
  pending.set(root, next.promise);
  try {
    await prior;
    return await operation();
  } finally {
    next.resolve();
    if (pending.get(root) === next.promise) pending.delete(root);
  }
}

export function withDocuments<T>(
  root: string,
  operation: (fs: ReadWriteFs) => Promise<T>,
  sources: readonly Source[] = [],
  writable = true,
  observe?: (root: string, fs: ReadWriteFs) => IFileSystem,
) {
  // Stable ordering prevents deadlocks for installations sharing collections.
  const roots = [...new Set([root, ...sources.map(source => source.root)])].sort();
  const acquire = (index: number): Promise<T> =>
    index < roots.length ? locked(roots[index], () => acquire(index + 1)) : perform();
  async function perform() {
    await mkdir(root, { recursive: true });
    const fs = new ReadWriteFs({ root });
    const mount = (root:string, disk = new ReadWriteFs({root})) => observe?.(root,disk) ?? disk;
    const knowledge = new MountableFs({
      mounts: sources.map(({ id, root, writable }) => ({
        mountPoint: "/" + id,
        filesystem: writable ? mount(root) : reader(root),
      })),
    });
    return active.run({ documents: writable ? mount(root,fs) : reader(root), knowledge }, operation, fs);
  }
  return acquire(0);
}

function currentMount(name: keyof Mounts) {
  return new Proxy({} as IFileSystem, {
    get(_, key) {
      const current = active.getStore()?.[name];
      if (!current) throw Error("No workspace grant for this operation");
      const value = Reflect.get(current, key);
      return typeof value === "function" ? value.bind(current) : value;
    },
  });
}

export async function mountDocuments({
  justBash,
  defaultFilesystem,
}: JustBashFilesystemContext) {
  const mounts = (["documents", "knowledge"] as const).map(name => ({
    mountPoint: "/workspace/" + name,
    filesystem: currentMount(name),
  }));
  for (const { mountPoint } of mounts)
    await defaultFilesystem.mkdir(mountPoint, { recursive: true });
  return new justBash.MountableFs({ base: defaultFilesystem as IFileSystem, mounts });
}
