import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join } from "node:path";
import { promisify } from "node:util";
import { gunzipSync } from "node:zlib";
import { unpackTar } from "modern-tar";
import { z } from "zod";

type Options = {
  repository: string;
  branch: string;
  directory: () => string;
};

const refreshInterval = 15 * 60 * 1000;
const sha = z.string().regex(/^[a-f0-9]{40}$/);
const manifest = z.object({
  generation: z.uuid(), previous: z.uuid().optional(), revision: sha, selection: z.string(),
  syncedAt: z.iso.datetime(), stale: z.boolean(),
});
type State = z.infer<typeof manifest>;
class Revoked extends Error {}
const execute = promisify(execFile);

// gh uses the host login or GH_TOKEN. Keep its diagnostics out of sessions.
async function get(path: string) {
  try {
    const { stdout } = await execute("gh", ["api", "--hostname", "github.com", path],
      { encoding: "buffer", timeout: 30000, maxBuffer: 32 * 1024 * 1024 });
    return stdout;
  } catch (error) {
    const stderr = String((error as { stderr?: Buffer }).stderr);
    if (/HTTP (401|403|404|410|451)|not logged|gh auth login/i.test(stderr)) throw new Revoked();
    throw Error("GitHub unavailable");
  }
}

// GitHub wraps the repository in one directory. Only write ordinary files.
async function unpack(archive: Buffer, root: string) {
  const entries = await unpackTar(gunzipSync(archive, { maxOutputLength: 64 * 1024 * 1024 }));
  await mkdir(root, { recursive: true, mode: 0o700 });
  for (const { header, data } of entries) {
    if (header.type !== "file" || !data) continue;
    const parts = header.name.split("/").slice(1);
    if (!parts.length || parts.some(p => !p || p === "." || p === ".." ||
        p.toLowerCase() === ".git" || /[\\:\0]/.test(p))) throw Error("Invalid archive path");
    const target = join(root, ...parts);
    await mkdir(dirname(target), { recursive: true, mode: 0o700 });
    await writeFile(target, data, { flag: "wx", mode: 0o600 });
  }
}

export function githubKnowledge({ repository, branch, directory }: Options) {
  if (!/^[\w-]+\/[\w.-]+$/.test(repository) ||
      !branch.split("/").every(part => /^[\w-][\w.-]*$/.test(part)))
    throw Error("Invalid GitHub source configuration");
  const selection = JSON.stringify([repository, branch]);
  let pending: Promise<ReturnType<typeof describe>> | undefined;
  let retryAfter = 0;
  function describe(dir: string, state: State) {
    const { generation, revision, syncedAt, stale } = state;
    return { kind: "snapshot" as const, root: join(dir, generation), revision, syncedAt, stale };
  }
  async function update(force: boolean) {
    const dir = directory();
    if (!isAbsolute(dir)) throw Error("Absolute snapshot directory required");
    const pointer = join(dir, "current.json");
    let prior: State | undefined;
    try {
      const state = manifest.parse(JSON.parse(await readFile(pointer, "utf8")));
      if (state.selection === selection) prior = state;
    } catch { /* No compatible local snapshot yet. */ }
    if (!force && prior && !prior.stale && Date.now() - Date.parse(prior.syncedAt) < refreshInterval)
      return describe(dir, prior);
    if (!force && Date.now() < retryAfter) {
      if (prior) return describe(dir, prior);
      throw Error("GitHub source unavailable");
    }
    async function commit(state: State) {
      const tmp = join(dir, randomUUID());
      await writeFile(tmp, JSON.stringify(state), { flag: "wx", mode: 0o600 });
      await rename(tmp, pointer);
      return describe(dir, state);
    }
    const generation = randomUUID();
    const next = join(dir, generation);
    try {
      const base = "repos/" + repository;
      const ref = await get(base + "/git/ref/heads/" + branch);
      const revision = sha.parse(JSON.parse(ref.toString()).object.sha);
      const syncedAt = new Date().toISOString();
      retryAfter = 0;
      if (prior?.revision === revision)
        return await commit({ ...prior, syncedAt, stale: false });
      await unpack(await get(base + "/tarball/" + revision), next);
      // Keep the last published root available to readers crossing a refresh.
      const result = await commit({ generation, previous: prior?.generation, selection, revision, syncedAt, stale: false });
      if (prior?.previous && prior.previous !== prior.generation) await rm(join(dir, prior.previous), { recursive: true, force: true }).catch(() => {});
      return result;
    } catch (error) {
      retryAfter = Date.now() + 60_000;
      await rm(next, { recursive: true, force: true });
      if (error instanceof Revoked) {
        await rm(pointer, { force: true });
        throw Error("GitHub source no longer accessible");
      }
      if (prior) return commit({ ...prior, stale: true });
      throw Error("GitHub source unavailable");
    }
  }
  function refresh(force = false) {
    pending ??= update(force).finally(() => { pending = undefined; });
    return pending;
  }
  return { open: () => refresh(), sync: () => refresh(true) };
}
