import { defineState } from "eve/context";
import { defineHook, type HookContext } from "eve/hooks";
import { documents, DocumentError, type DocumentGrant } from "./documents";

// Preserve the state key so existing sessions still enforce their original grant.
const working = defineState<{ scope: string; files?: unknown }>(
  "melon.working-copy",
  () => ({ scope: "" }),
);

export type WorkspaceResolver = (
  session: Pick<HookContext["session"], "id" | "auth" | "parent">,
) => Promise<DocumentGrant | null>;
export function workingScope(grant: DocumentGrant | null) {
  if (!grant) return "";
  // An installation can pin a revalidated assignment instead of a particular
  // layout. Live permissions still govern every tool and document operation.
  const access = grant.binding ? [{
    binding: grant.binding, author: grant.author,
    writes: grant.knowledge?.filter(source => source.writable).map(source => source.id).sort() ?? [],
  }] :
    (grant.knowledge ?? []).flatMap(({ id, root, writable, lesson, edit, projection }) =>
      projection ? [[id, projection.scope, ...projection.paths]] :
      root ? [lesson ? [id, "lesson", root] : edit ? [id, "edit", root, edit.file] : [id, writable]] : []);
  const key = JSON.stringify([grant.agent, grant.audience, ...access]);
  return grant.writable ? key : "read-only:" + key;
}

// A legacy scope has no stored binding in Eve. Only a host that verified the
// original session's assignment may migrate it. No new general writes.
export function legacyScope(previous: string, grant: DocumentGrant | null) {
  if (!grant?.binding || (previous.startsWith("read-only:") && grant.writable)) return false;
  try {
    const [agent, audience, ...sources] = JSON.parse(previous.replace(/^read-only:/, ""));
    return agent === grant.agent && audience === grant.audience && sources.every(Array.isArray) &&
      (grant.knowledge ?? []).every(source => !source.writable ||
        sources.some(([id, writable]: unknown[]) => id === source.id && writable === true));
  } catch {
    return false;
  }
}

// A signed wake can continue a chat with fewer files. The live resolver still
// gates each operation. Never widen or replace the operator's original grant.
export function restrictedWake(auth: HookContext["session"]["auth"]["current"], original: string, current: string) {
  if (!current || auth?.principalType !== "service") return false;
  const mount = auth.attributes.melonMount;
  if (!mount || !(
    (auth.authenticator === "scheduled-wake" && auth.principalId === "scheduled-wake/" + mount) ||
    (auth.authenticator === "workspace-schedule" && auth.principalId === "workspace/" + mount)
  )) return false;
  const readOnly = "read-only:";
  if (original.startsWith(readOnly) && !current.startsWith(readOnly)) return false;
  const unpack = (scope: string) => JSON.parse(scope.replace(/^read-only:/, "")) as unknown[];
  try {
    const [agent, audience, ...before] = unpack(original);
    const [nextAgent, nextAudience, ...after] = unpack(current);
    if (!before.every(Array.isArray)) return false;
    const previous = new Set(before.map(item => JSON.stringify(item)));
    return nextAgent === agent && nextAudience === audience && after.length < before.length &&
      after.every(item => previous.has(JSON.stringify(item)));
  } catch {
    return false;
  }
}

export function workspaceHooks(
  resolve: WorkspaceResolver,
  guides?: (agent: string) => Record<string, string>,
) {
  return defineHook({
    events: {
      async "turn.started"(_, ctx) {
        const grant = await resolve(ctx.session);
        // An explicitly unmounted service event can continue a conversation
        // without acquiring its files or replacing the operator's pinned scope.
        const auth = ctx.session.auth.current;
        if (!grant && auth?.principalType === "service" && auth.attributes.workspaceMode === "unmounted") return;
        const previous = working.get();
        const scope = workingScope(grant);
        if (previous.scope && previous.scope !== scope && !legacyScope(previous.scope, grant)) {
          if (restrictedWake(auth, previous.scope, scope)) return;
          ctx.end("Workspace access changed. Start a new chat or Slack thread.");
          throw new DocumentError(403);
        }
        if (!grant) return;
        if (!previous.scope && grant.writable && guides) {
          await documents(async () => {
            const current = await resolve(ctx.session);
            return workingScope(current) === scope ? current : null;
          }).initialize(guides(grant.agent));
        }
        // The mount hides any underlying files without changing them.
        if (previous.scope !== scope || previous.files)
          working.update(() => ({ scope }));
      },
    },
  });
}
