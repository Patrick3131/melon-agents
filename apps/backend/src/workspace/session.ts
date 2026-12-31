import { sql } from "../store";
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
  const key = JSON.stringify([2, grant.team ?? null, grant.agent, grant.audience, ...access]);
  return grant.writable ? key : "read-only:" + key;
}

// Eve gives a nested child its parent ID but no ancestor roles. Only a
// successfully mounted child can pass the same workspace to the next level.
function identity(grant: DocumentGrant) {
  return JSON.stringify([grant.agent, grant.team, grant.audience, grant.database, grant.binding, grant.writable]);
}

type Session = Parameters<WorkspaceResolver>[0];
export async function rememberChild(session: Session, grant: DocumentGrant) {
  if (!session.parent?.rootSessionId) return;
  await sql("INSERT INTO melon_workspace_children(session_id,root_id,scope) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING",
    [session.id, session.parent.rootSessionId, identity(grant)]);
}

export async function inheritsWorkspace(session: Session, grant: DocumentGrant) {
  const parent = session.parent;
  if (!parent || parent.sessionId === parent.rootSessionId) return true;
  const [row] = await sql("SELECT scope FROM melon_workspace_children WHERE session_id=$1 AND root_id=$2",
    [parent.sessionId, parent.rootSessionId]);
  return row?.scope === identity(grant);
}

function unpack(scope: string) {
  const [version, team, agent, audience, ...sources]: unknown[] = JSON.parse(scope.replace(/^read-only:/, ""));
  if (version !== 2 || typeof agent !== "string" || typeof audience !== "string")
    throw Error("Invalid workspace scope");
  return { team, agent, audience, sources };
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
    if (team !== nextTeam) return false;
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
        if (previous.scope && previous.scope !== scope) {
          if (restrictedWake(auth, previous.scope, scope)) return;
          ctx.end("Workspace access changed. Start a new chat or Slack thread.");
          throw new DocumentError(403);
        }
        if (!grant) return;
        if (!previous.scope && grant.teamRoot === undefined && grant.writable && guides) {
          await documents(async () => {
            const current = await resolve(ctx.session);
            return workingScope(current) === scope ? current : null;
          }).initialize(guides(grant.agent));
        }
        await rememberChild(ctx.session, grant);
        // The mount hides any underlying files without changing them.
        if (previous.scope !== scope || previous.files)
          working.update(() => ({ scope }));
      },
    },
  });
}
