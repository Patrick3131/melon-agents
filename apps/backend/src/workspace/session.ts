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
function serializeScope(grant: DocumentGrant | null, version: 1 | 2) {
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
  const key = JSON.stringify(version === 1
    ? [grant.agent, grant.audience, ...access]
    : [2, grant.team ?? null, grant.agent, grant.audience, ...access]);
  return grant.writable ? key : "read-only:" + key;
}

export function workingScope(grant: DocumentGrant | null) {
  return serializeScope(grant, 2);
}

function unpack(scope: string) {
  const values: unknown[] = JSON.parse(scope.replace(/^read-only:/, ""));
  if (!Array.isArray(values)) throw Error("Invalid workspace scope");
  const versioned = values[0] === 2;
  const [agent, audience, ...sources] = versioned ? values.slice(2) : values;
  if (typeof agent !== "string" || typeof audience !== "string") throw Error("Invalid workspace identity");
  return { team: versioned ? values[1] : undefined, agent, audience, sources };
}

// A legacy scope has no stored binding in Eve. Only a host that verified the
// original session's assignment may migrate it. No new general writes.
export function legacyScope(previous: string, grant: DocumentGrant | null) {
  if (!grant || (previous.startsWith("read-only:") && grant.writable)) return false;
  // The host resolved the current role and assignment before translating v1.
  if (previous === serializeScope(grant, 1)) return true;
  if (grant.team && grant.knowledge?.some(folder => folder.inheritScopeFrom)) {
    // Existing chats can predate some or all of the inherited mounts.
    // Preserve every previously bound source and compare it exactly.
    try {
      const { sources } = unpack(previous);
      const existing = new Set(sources.flatMap(item => Array.isArray(item) ? [item[0]] :
        (item as {writes?:string[]})?.writes ?? []));
      const retained = grant.knowledge.filter(folder => !folder.inheritScopeFrom || existing.has(folder.id));
      const added = grant.knowledge.filter(folder => !retained.includes(folder));
      if (added.length && added.every(folder => folder.root && retained.some(prior =>
        prior.id === folder.inheritScopeFrom && prior.root && !prior.lesson && !prior.edit &&
        (folder.id === "team_notes" ? !folder.edit || prior.writable : prior.writable === folder.writable)))) {
        const earlier = { ...grant, knowledge: retained };
        if (previous === serializeScope(earlier, 1) || previous === workingScope(earlier)) return true;
      }
    } catch { return false; }
  }
  if (!grant.binding) return false;
  try {
    const { agent, audience, sources, team } = unpack(previous);
    if (team !== undefined && team !== (grant.team ?? null)) return false;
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
  try {
    const { agent, audience, sources: before, team } = unpack(original);
    const { agent: nextAgent, audience: nextAudience, sources: after, team: nextTeam } = unpack(current);
    if (team !== undefined && team !== nextTeam) return false;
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
