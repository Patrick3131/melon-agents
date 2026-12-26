import { createHash } from "node:crypto";
import { resolve } from "node:path";

/** Preserve the on-disk identity across agent and dashboard mounts. */
export function documentRoot(directory: string, world: string, agent: string, audience: string) {
  const key = createHash("sha256").update(JSON.stringify([agent, audience])).digest("hex");
  return resolve(directory, "documents", world, key);
}
