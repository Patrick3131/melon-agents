import type { KnowledgeSource, KnowledgeCaller } from "../host";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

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
  return { kind: "local" as const, root, fixed:Object.keys(defaults) };
}


/** Publish an immutable folder after authorization. The directory is private
 * to this source. Readers must never see a partially written revision. */
export async function openMarkdownSnapshot(directory: string, files: Record<string, string>) {
  const entries = Object.entries(files).sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0);
  if (!entries.length || entries.some(([name]) => !/^(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+\.md$/.test(name)))
    throw Error("Invalid Markdown snapshot path");
  const revision = createHash("sha256").update(JSON.stringify(entries)).digest("hex");
  const root = join(directory, revision);
  const snapshot = async () => ({
    kind: "snapshot" as const, root, revision, paths: Object.keys(files), syncedAt: (await stat(root)).mtime.toISOString(),
  });
  try { return await snapshot(); } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const temp = await mkdtemp(join(directory, ".snapshot-"));
  try {
    for (const [name, body] of entries) {
      const file = join(temp, name);
      await mkdir(dirname(file), {recursive:true, mode:0o700});
      await writeFile(file, body, {flag:"wx",mode:0o600});
    }
    try { await rename(temp, root); } catch (error) {
      // Another reader may have published this same complete revision.
      if (!["EEXIST","ENOTEMPTY"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
    }
  } finally { await rm(temp,{recursive:true,force:true}); }
  return snapshot();
}

/** A read-only view of the definitions supplied by an installation. */
export function roleDocuments(
  root: () => string,
  files: Record<string, string>,
  allow: (session: Extract<KnowledgeCaller, { kind: "agent" }>["session"]) => boolean,
): KnowledgeSource {
  return {
    id: "instructions",
    label: "Agent instructions",
    access: caller => (caller.kind === "dashboard" ? caller.mode === "local" : allow(caller.session)) ? "read" : null,
    open: () => openMarkdownSnapshot(root(), files),
  };
}

/** One document per registered role. The installer binds its storage to the authorized workspace. */
export function roleLessons(
  role: string, name: string, root: (caller?: KnowledgeCaller) => string,
  allow: (caller: KnowledgeCaller) => boolean,
): KnowledgeSource {
  return {
    id: "lessons_" + role, label: name + " lessons", audience: name,
    collection: { id: "lessons", name: "Lessons" },
    lesson: true,
    explorer: { parent: "instructions", directory: role === "coordinator" ? undefined : "subagents/" + role },
    document: { file: "lessons.md", maxLength: 2500, inExplorer: true, writerRoles: [role] },
    access: caller => (caller.kind === "dashboard" ? caller.mode === "local" : caller.role === role)
      && allow(caller) ? "write" : null,
    open: caller => openLocalFolder(root(caller), { "lessons.md": "" }),
  };
}

export type TeamFiles = {
  /** Reserve one connected directory across the team. Source IDs map to relative paths within it. */
  connected?: { folder: string; sources: Record<string, string> };
  id: string; agreements?: string; context?: string };

export function teamTemplates({ agreements, context }: Omit<TeamFiles, "id"> = {}): Record<string, string> {
  const working = `# Working agreements

## Organising work

- Check CONTEXT.md and search for related work before creating a new copy.
- Maintain one source of truth. Update existing documents instead of creating duplicates. Archive superseded work only when it has historical value. Keep current status with the work itself.
- Use descriptive names and follow the conventions you find. Create folders as needed.
- Keep evidence, analysis, scripts and conclusions for the same task together.
- Use Markdown for notes and SQLite when you need to query or update structured data.
- Keep disposable calculations in scratch space and business records in their owning systems.

## Working together

- Leave enough context for a colleague to understand the result and continue the work.
- Update CONTEXT.md when a priority, useful reference or location changes. Repair links after moves.
- Preserve unique evidence, decisions and sharing limits when merging notes.
- Add a local guide only when a folder needs its own conventions.
`;
  return {
    "AGENTS.md": agreements ? working + "\n" + agreements.trim() + "\n" : working,
    "CONTEXT.md": context ?? `# Workspace context

## Current priorities
<!-- List the outcomes that matter now. Link to the brief for details. -->

## Where to find things
<!-- Link to existing folders, records or files. Say what belongs in each. -->

## Active work
<!-- Link to the best starting point for each active item. Note the next useful step or open question. -->
`,
  };
}

// A directory, even an empty one, belongs to the team after initial setup.
export async function openTeamFolder(root: string, team: TeamFiles) {
  try {
    await stat(root);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    await mkdir(dirname(root), { recursive: true });
    const temp = await mkdtemp(join(dirname(root), ".team-"));
    try {
      await openLocalFolder(temp, teamTemplates(team));
      try { await rename(temp, root); } catch (error) {
        if (!["EEXIST","ENOTEMPTY"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
      }
    } finally { await rm(temp, { recursive: true, force: true }); }
  }
  return { kind: "local" as const, root };
}
