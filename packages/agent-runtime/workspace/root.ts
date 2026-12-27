import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

/** Preserve the on-disk identity across agent and dashboard mounts. */
export function documentRoot(directory: string, world: string, agent: string, audience: string) {
  const key = createHash("sha256").update(JSON.stringify([agent, audience])).digest("hex");
  return resolve(directory, "documents", world, key);
}

/** Call inside a knowledge source's open() after the host has checked its grant.
 * Defaults are installation-owned files in this folder, never copies from a private workspace.
 */
export async function openLocalFolder(root: string, defaults: Record<string, string> = {}) {
  await mkdir(root, { recursive: true });
  for (const [file, body] of Object.entries(defaults)) {
    if (!file || file === "." || file === ".." || /[/\\]/.test(file)) throw Error("Invalid initial file name");
    try {
      await writeFile(join(root, file), body, { flag: "wx" });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
  }
  return { kind: "local" as const, root };
}
