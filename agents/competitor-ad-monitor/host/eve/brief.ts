import type { KnowledgeSource, WorkspaceFiles } from "@melon/agent-runtime/host";
import { directoryFor, documents } from "@melon/backend/documents";
import { workspaceAudience } from "../access";
import { installationDB } from "../db";

import { briefDocument as document } from "../../agent/lib/capabilities";
const scope = () => ({ agent: "competitor-ad-monitor", audience: workspaceAudience() + "/brief" });
export function briefFiles(check: () => void) {
  return documents(async () => {
    check();
    return { ...scope(), author: "monitor", writable: true };
  });
}
type Focus = { body?: string; revision?: number; migrated?: boolean };
export async function prepare(db: ReturnType<typeof installationDB>, files: WorkspaceFiles) {
  if ((await db.get<Focus>("focus"))?.migrated) return;
  await db.locked<Focus, void>("focus", {}, async (legacy, save) => {
    if (legacy.migrated) return;
    const body = legacy.body ?? "";
    if (
      typeof body !== "string" ||
      body.length > document.maxLength ||
      !body.isWellFormed() ||
      body.includes("\0")
    )
      throw Error("Review legacy focus before import");
    await files.initialize({ [document.file]: body });
    const draft = await files.read(document.file);
    if ((body && draft.body !== body) || draft.body.length > document.maxLength)
      throw Error("Reconcile team brief before import");
    // Retain original SQL text and revision solely as a rollback snapshot.
    legacy.migrated = true;
    await save();
  });
}

export const briefSource: KnowledgeSource = {
  id: "brief",
  label: "Team brief",
  document,
  access: (caller) => (caller.kind === "dashboard" && caller.mode === "local" ? "write" : null),
  async open() {
    const { sql } = await import("@melon/backend/store");
    await prepare(
      installationDB(sql),
      briefFiles(() => {}),
    );
    return { kind: "local", root: directoryFor(scope()) };
  },
};
