import { createHash } from "node:crypto";
import { defineState } from "eve/context";
import { call } from "eve/events";
import { defineHook, type HookContext } from "eve/hooks";
import {
  documents,
  documentPath,
  DocumentError,
  type DocumentGrant,
} from "./documents";

type Sandbox = Awaited<ReturnType<HookContext["getSandbox"]>>;
type Baseline = Record<string, { revision: string; digest: string }>;
type Snapshot = { scope: string; files: Baseline };
const working = defineState<Snapshot>("melon.working-copy", () => ({
  scope: "",
  files: {},
}));
const digest = (body: string) =>
  createHash("sha256").update(body).digest("hex");
const directory = "documents";
const filePath = (path: string) => directory + "/" + path;
const maxFiles = 250;
const maxBytes = 8 * 1024 * 1024;

async function scan(sandbox: Sandbox) {
  // Constant command. Never interpolate a path or follow links into scratch.
  const result = await sandbox.run({
    command: String.raw`mkdir -p documents &&
    find documents -print0 | while IFS= read -r -d "" f; do
      if [ -L "$f" ]; then exit 7; fi
    done && find documents -type f -print0`,
  });
  if (result.exitCode !== 0) throw Error("Cannot inspect workspace documents");
  const paths = result.stdout.split("\0").filter(Boolean);
  if (paths.length > maxFiles) throw Error("Working copy file limit exceeded");
  const files = new Map<string, string>();
  let total = 0;
  for (const name of paths) {
    if (!name.startsWith(directory + "/"))
      throw Error("Invalid workspace path");
    const path = documentPath.parse(name.slice(directory.length + 1));
    const data = await sandbox.readBinaryFile({ path: name });
    if (!data) continue;
    total += data.length;
    if (total > maxBytes || data.length > 1024 * 1024)
      throw Error("Working copy exceeds the text limit");
    files.set(path, new TextDecoder("utf-8", { fatal: true }).decode(data));
  }
  return files;
}

export async function reconcile(
  sandbox: Sandbox,
  store: ReturnType<typeof documents>,
  before: Baseline,
  save: boolean,
) {
  const local = await scan(sandbox);
  const files: Baseline = Object.assign(Object.create(null), before);
  const conflicts: string[] = [];
  if (save)
    for (const [path, body] of local) {
      const base = Object.hasOwn(before, path) ? before[path] : undefined;
      const hash = digest(body);
      if (hash === base?.digest) continue;
      try {
        const saved = await store.save({
          path,
          body,
          parent: base?.revision ?? null,
        });
        files[path] = { revision: saved.revision, digest: hash };
      } catch (error) {
        if (!(error instanceof DocumentError && error.status === 409))
          throw error;
        // Preserve the draft separately and restore the canonical version.
        const copy = "conflicts/" + hash + ".md";
        const draft = await store.save({ path: copy, body, parent: null });
        files[copy] = { revision: draft.revision, digest: hash };
        await sandbox.writeTextFile({ path: filePath(copy), content: body });
        local.delete(path);
        conflicts.push(path + " → " + copy);
      }
    }
  let bytes = 0;
  for (let offset = 0; ; offset += 100) {
    const page = await store.list({ offset });
    for (const entry of page) {
      const path = entry.path;
      const base = Object.hasOwn(files, path) ? files[path] : undefined;
      const body = local.get(path);
      if (body !== undefined) {
        bytes += Buffer.byteLength(body);
        if (base?.revision === entry.revision) continue;
      }
      if (
        offset >= maxFiles ||
        (Object.keys(files).length >= maxFiles && !base)
      )
        throw Error("Workspace limit exceeded");
      const next = await store.read(path, entry.revision);
      if (
        body !== undefined &&
        digest(body) !== base?.digest &&
        body !== next.body
      ) {
        // This session has an unsaved draft. Keep its original revision for CAS.
        continue;
      }
      bytes +=
        Buffer.byteLength(next.body) -
        (body === undefined ? 0 : Buffer.byteLength(body));
      if (bytes > maxBytes) throw Error("Workspace exceeds text limit");
      await sandbox.writeTextFile({ path: filePath(path), content: next.body });
      files[path] = { revision: next.revision, digest: digest(next.body) };
    }
    if (page.length < 100) break;
  }
  return { files, conflicts };
}

export type WorkspaceResolver = (
  session: Pick<HookContext["session"], "id" | "auth" | "parent">,
) => Promise<DocumentGrant | null>;
// A read-only scratch file must never become a pending shared edit. Keep
// existing writable session bindings stable across the upgrade.
export function workingScope(grant: DocumentGrant | null) {
  if (!grant) return "";
  const key = JSON.stringify([grant.agent, grant.audience]);
  return grant.writable ? key : "read-only:" + key;
}

export function workspaceHooks(
  resolve: WorkspaceResolver,
  delegates: string[] = [],
  guides?: (agent: string) => Record<string, string>,
) {
  async function sync(ctx: HookContext, save: boolean) {
    const grant = await resolve(ctx.session);
    const previous = working.get();
    const scope = workingScope(grant);
    if (previous.scope && previous.scope !== scope) {
      ctx.end("Workspace access changed");
      throw new DocumentError(403);
    }
    if (!grant) return;
    const store = documents(async () => {
      const current = await resolve(ctx.session);
      return workingScope(current) === scope ? current : null;
    });
    if (!previous.scope && grant.writable && guides)
      await store.initialize(guides(grant.agent));
    const { files, conflicts } = await reconcile(
      await ctx.getSandbox(),
      store,
      previous.files,
      save && grant.writable,
    );
    working.update(() => ({ scope, files }));
    if (conflicts.length) ctx.emitData("workspace-conflict", { conflicts });
  }
  return defineHook({
    events: {
      "turn.started": (_, ctx) => sync(ctx, false),
      async "call.settled"(event, ctx) {
        const c = call(ctx.view, event.data.callId);
        if (!c) return;
        // Eve prefixes dynamic tool names from mounted extensions.
        const name = c.name.split("__").at(-1)!;
        if (
          name === "read_file" &&
          c.state === "completed" &&
          c.input &&
          typeof c.input === "object" &&
          "filePath" in c.input &&
          typeof c.input.filePath === "string"
        ) {
          const path = c.input.filePath
            .replace(/^\/workspace\//, "")
            .replace(/^\.\//, "");
          if (!path.startsWith("documents/")) return;
          const relative = path.slice("documents/".length);
          const snapshot = working.get();
          const base = Object.hasOwn(snapshot.files, relative)
            ? snapshot.files[relative]
            : null;
          if (!base) return;
          const current = await resolve(ctx.session);
          if (!current || snapshot.scope !== workingScope(current)) return;
          const live = await (await ctx.getSandbox()).readBinaryFile({ path });
          if (
            live &&
            createHash("sha256").update(live).digest("hex") === base.digest
          ) {
            await documents(async () => current).recordRead(
              relative,
              base.revision,
              c.callId,
            );
          }
          return;
        }
        if (["write_file", "edit_file", "bash", "workflow"].includes(name))
          await sync(ctx, true);
        else if (c.kind === "agent" || delegates.includes(c.name))
          await sync(ctx, false);
      },
    },
  });
}
